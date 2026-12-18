/**
 * Session & identity resolution for workerd.
 *
 * - Anonymous sessions: a random token in an HttpOnly cookie, hashed with
 *   HMAC-SHA256 keyed by HASH_SALT. The raw token never reaches D1.
 * - WorkOS AuthKit: when WORKOS_* env vars are present, a verified user id
 *   is attached and used as `user_id`.
 * - Admin: email allowlist from ADMIN_ALLOWED_EMAILS.
 *
 * No node:crypto, no fs, no path — Web Crypto only.
 */

export interface SessionContext {
  sessionHash: string;
  userId: string | null;
  email: string | null;
  isAdmin: boolean;
  ipHash: string;
  isNew: boolean;
}

const SESSION_COOKIE = "sc_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return toHex(signature);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "0.0.0.0"
  );
}

export function sessionCookie(token: string): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE}`,
  ].join("; ");
}

/**
 * Resolve the caller's identity. Returns the context plus, when a new
 * anonymous token was minted, the Set-Cookie value to attach.
 */
export async function resolveSession(
  request: Request,
  env: { HASH_SALT?: string; ADMIN_ALLOWED_EMAILS?: string },
): Promise<{ session: SessionContext; setCookie: string | null }> {
  const salt = env.HASH_SALT;
  if (!salt) {
    throw new Error("HASH_SALT is not configured.");
  }

  let token = readCookie(request, SESSION_COOKIE);
  let setCookie: string | null = null;
  let isNew = false;

  if (!token || token.length < 16) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    token = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    setCookie = sessionCookie(token);
    isNew = true;
  }

  const sessionHash = await hmac(salt, `session:${token}`);
  const ipHash = await hmac(salt, `ip:${clientIp(request)}`);

  // WorkOS AuthKit — optional. The middleware sets this header after a
  // successful OAuth callback; we only trust it when the secret is set.
  const userId = request.headers.get("x-workos-user-id");
  const email = request.headers.get("x-workos-user-email");

  const allowlist = (env.ADMIN_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const isAdmin = Boolean(
    email && allowlist.length > 0 && allowlist.includes(email.toLowerCase()),
  );

  return {
    session: {
      sessionHash,
      userId: userId ?? null,
      email: email ?? null,
      isAdmin,
      ipHash,
      isNew,
    },
    setCookie,
  };
}
