/**
 * WorkOS AuthKit admin authentication. Ordinary chatters never authenticate —
 * this module exists exclusively to protect the moderation console.
 *
 * Production: the admin is redirected to WorkOS hosted sign-in, the
 * authorization code is exchanged server-side, the signed-in e-mail is
 * checked against ADMIN_ALLOWED_EMAILS, and a signed session cookie is
 * issued. Verification of that cookie is server-side on every admin request.
 *
 * Sandbox: when ADMIN_DEV_PASSCODE is set, a development gate using the same
 * signed cookie exists so the console can be reviewed without WorkOS. It is
 * clearly labeled in the UI and never active when WorkOS is configured.
 */

import "server-only";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { getRuntime } from "../server/env";
import { hmacHex } from "../server/hash";
import { ApiError } from "../server/errors";

const COOKIE_NAME = "sc_admin";
const SESSION_TTL_MS = 8 * 3_600_000;

export interface AdminSession {
  email: string;
  expiresAt: number;
}

function signSession(session: AdminSession): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  return `${payload}.${hmacHex(payload)}`;
}

function parseSession(cookieValue: string): AdminSession | null {
  const [payload, signature] = cookieValue.split(".");
  if (!payload || !signature) return null;
  if (hmacHex(payload) !== signature) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AdminSession;
    if (typeof session.email !== "string" || typeof session.expiresAt !== "number") return null;
    if (session.expiresAt < Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

function secureCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function issueAdminCookie(email: string): string {
  const session: AdminSession = { email, expiresAt: Date.now() + SESSION_TTL_MS };
  return `${COOKIE_NAME}=${signSession(session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`;
}

/** Reads and verifies the admin session from a request's cookie header. */
export function readAdminSession(request: Request): AdminSession | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== COOKIE_NAME) continue;
    return parseSession(rest.join("="));
  }
  return null;
}

/** Full authorization check: valid session AND allowlisted identity. */
export function requireAdmin(request: Request): AdminSession {
  const runtime = getRuntime();
  const session = readAdminSession(request);
  if (!session) {
    throw new ApiError(401, "Sign in to the moderation console.");
  }
  if (runtime.workos.allowedEmails.length > 0 && !runtime.workos.allowedEmails.includes(session.email)) {
    throw new ApiError(403, "This account is not authorized for the moderation console.");
  }
  return session;
}

export function adminAuthMode(): "workos" | "dev-passcode" | "disabled" {
  const runtime = getRuntime();
  if (runtime.workos.apiKey && runtime.workos.clientId) return "workos";
  if (runtime.adminDevPasscode) return "dev-passcode";
  return "disabled";
}

/** Constant-time check of the development passcode. */
export function checkDevPasscode(passcode: string): boolean {
  const runtime = getRuntime();
  if (!runtime.adminDevPasscode || adminAuthMode() !== "dev-passcode") return false;
  return secureCompare(passcode, runtime.adminDevPasscode);
}

export function workosAuthorizeUrl(redirectUri: string, state: string): string {
  const runtime = getRuntime();
  if (!runtime.workos.clientId) throw new Error("WorkOS client id is not configured.");
  const params = new URLSearchParams({
    client_id: runtime.workos.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
  });
  return `https://api.workos.com/user_management/authorize?${params.toString()}`;
}

export function issueStateCookie(state: string): string {
  return `sc_admin_state=${state}; Path=/api/admin/auth; HttpOnly; SameSite=Lax; Max-Age=600`;
}

export function readStateCookie(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "sc_admin_state") return rest.join("=");
  }
  return null;
}

export function newState(): string {
  return randomBytes(16).toString("hex");
}

interface WorkOsUser {
  email: string;
}

/** Exchanges an authorization code for the signed-in admin identity. */
export async function exchangeWorkOsCode(code: string, redirectUri: string): Promise<WorkOsUser> {
  const runtime = getRuntime();
  if (!runtime.workos.apiKey || !runtime.workos.clientId) {
    throw new Error("WorkOS is not configured.");
  }
  const response = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Basic ${Buffer.from(runtime.workos.apiKey).toString("base64")}`,
    },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: runtime.workos.clientId,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) {
    throw new Error("WorkOS rejected the sign-in.");
  }
  const payload = (await response.json()) as { user?: { email?: string } };
  const email = payload.user?.email;
  if (!email) throw new Error("WorkOS returned no identity for this sign-in.");
  return { email };
}
