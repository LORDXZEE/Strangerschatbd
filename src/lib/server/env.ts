/** Server-side environment access and runtime mode detection.
 * Everything privileged is read here; the client bundle never imports this.
 * 
 * In the production Cloudflare Workers deployment the only binding that matters
 * is D1 (`env.DB` → `globalThis.__SC_D1`). All stores (ephemeral, realtime,
 * durable) are backed by D1. There is no node:sqlite, no Firebase RTDB, and
 * no Neon HTTP fallback any more.
 */

import "server-only";

export interface RuntimeConfig {
  /** Always true in the production Cloudflare Workers deployment. */
  production: true;
  hashSalt: string;
  /** Not used for store backing anymore, but kept for hash-based identifiers. */
  dbDir: string;
  turnstileSecret: string | null;
  turnstileSiteKey: string | null;
  firebase: never; // deliberately absent — Firebase is removed
  neonUrl: never; // deliberately absent — Neon durable store is removed
  workos: {
    apiKey: string | null;
    clientId: string | null;
    cookiePassword: string | null;
    allowedEmails: string[];
  };
  adminDevPasscode: string | null;
  /** Scripted practice partner; off in production. */
  demoPartner: boolean;
}

function boolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === "1" || value.toLowerCase() === "true" || value.toLowerCase() === "on";
}

export function getRuntime(): RuntimeConfig {
  const env = process.env;

  const hashSalt = env.HASH_SALT || "strangerschatbd-fallback-salt-generated-at-runtime";

  return {
    production: true,
    hashSalt,
    dbDir: env.DB_DIR && env.DB_DIR.length > 0 ? env.DB_DIR : path.join(process.cwd(), "db"),
    turnstileSecret: env.TURNSTILE_SECRET_TOKEN ?? null,
    turnstileSiteKey: env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null,
    firebase: {} as never,
    neonUrl: null as never,
    workos: {
      apiKey: env.WORKOS_API_KEY ?? null,
      clientId: env.WORKOS_CLIENT_ID ?? null,
      cookiePassword: env.WORKOS_COOKIE_PASSWORD ?? null,
      allowedEmails: (env.ADMIN_ALLOWED_EMAILS ?? "")
        .split(",")
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean),
    },
    adminDevPasscode: env.ADMIN_DEV_PASSCODE && env.ADMIN_DEV_PASSCODE.length > 0
      ? env.ADMIN_DEV_PASSCODE
      : null,
    demoPartner: boolEnv(env.DEMO_PARTNER, false),
  };
}
