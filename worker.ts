/**
 * Custom Worker entry for OpenNext.
 *
 * Publishes the D1 binding and the env object on globalThis before the
 * OpenNext handler runs, so the container factory can build D1-backed
 * stores without importing anything Node-specific.
 */

// @ts-expect-error — generated at build time by `opennextjs-cloudflare build`
import openNextWorker from "./.open-next/worker.js";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  HASH_SALT: string;
  FIREBASE_DB_URL?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  TURNSTILE_SECRET_TOKEN?: string;
  NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string;
  WORKOS_API_KEY?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_COOKIE_PASSWORD?: string;
  ADMIN_ALLOWED_EMAILS?: string;
}

type Globals = {
  __SC_D1?: D1Database;
  __SC_ENV?: Env;
  __SC_CONTAINER?: unknown;
};

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const g = globalThis as unknown as Globals;

    if (env.DB) g.__SC_D1 = env.DB;
    g.__SC_ENV = env;

    return openNextWorker.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
