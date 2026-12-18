/**
 * Custom Worker entry for OpenNext.
 *
 * Exposes the D1 binding to the app on globalThis.__SC_D1 before the
 * OpenNext handler runs. Both the ephemeral queue store and the durable
 * moderation store read that global, so no Neon (or any other external
 * database) is required.
 */

// @ts-expect-error — generated at build time by `opennextjs-cloudflare build`
import openNextWorker from "./.open-next/worker.js";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  HASH_SALT: string;
  FIREBASE_DB_URL: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (env.DB) {
      (globalThis as unknown as { __SC_D1?: D1Database }).__SC_D1 = env.DB;
    }
    return openNextWorker.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
