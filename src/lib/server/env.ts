/**
 * Server-side environment access and runtime mode detection.
 * Everything privileged is read here; the client bundle never imports this.
 */

import "server-only";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

export interface RuntimeConfig {
  /** true when durable production credentials are wired up. */
  production: boolean;
  hashSalt: string;
  dbDir: string;
  turnstileSecret: string | null;
  turnstileSiteKey: string | null;
  firebase: {
    projectId: string | null;
    clientEmail: string | null;
    privateKey: string | null;
    /** Set whenever the firebase object itself exists. */
    dbUrl: string;
  } | null;
  neonUrl: string | null;
  workos: {
    apiKey: string | null;
    clientId: string | null;
    cookiePassword: string | null;
    allowedEmails: string[];
  };
  adminDevPasscode: string | null;
  /** Scripted practice partner; on in sandbox, off in production unless forced. */
  demoPartner: boolean;
}

function boolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === "1" || value.toLowerCase() === "true" || value.toLowerCase() === "on";
}

function loadSalt(dbDir: string): string {
  // A stable local salt keeps sandbox ban hashes meaningful across restarts.
  const saltPath = path.join(dbDir, ".salt");
  try {
    if (existsSync(saltPath)) {
      return readFileSync(saltPath, "utf8").trim();
    }
  } catch {
    // fall through to generation
  }
  const salt = randomBytes(32).toString("hex");
  try {
    mkdirSync(dbDir, { recursive: true });
    writeFileSync(saltPath, salt + "\n", { mode: 0o600 });
  } catch {
    // Read-only filesystem in some deploys: salt stays per-boot, still correct
    // for a single process lifetime.
  }
  return salt;
}

export function getRuntime(): RuntimeConfig {
  const env = process.env;
  const dbDir = env.DB_DIR && env.DB_DIR.length > 0 ? env.DB_DIR : path.join(process.cwd(), "db");
  const firebase = env.FIREBASE_DB_URL
    ? {
        projectId: env.FIREBASE_PROJECT_ID ?? null,
        clientEmail: env.FIREBASE_CLIENT_EMAIL ?? null,
        privateKey: (env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n") || null,
        dbUrl: env.FIREBASE_DB_URL,
      }
    : null;
  const neonUrl = env.NEON_DATABASE_URL ?? null;
  const production = neonUrl !== null;

  return {
    production,
    hashSalt: env.HASH_SALT || loadSalt(dbDir),
    dbDir,
    turnstileSecret: env.TURNSTILE_SECRET_TOKEN ?? null,
    turnstileSiteKey: env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null,
    firebase,
    neonUrl,
    workos: {
      apiKey: env.WORKOS_API_KEY ?? null,
      clientId: env.WORKOS_CLIENT_ID ?? null,
      cookiePassword: env.WORKOS_COOKIE_PASSWORD ?? null,
      allowedEmails: (env.ADMIN_ALLOWED_EMAILS ?? "")
        .split(",")
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean),
    },
    adminDevPasscode: env.ADMIN_DEV_PASSCODE && env.ADMIN_DEV_PASSCODE.length > 0 ? env.ADMIN_DEV_PASSCODE : null,
    demoPartner: boolEnv(env.DEMO_PARTNER, !production),
  };
}
