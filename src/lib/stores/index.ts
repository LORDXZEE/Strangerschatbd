/**
 * Container factory — the single place stores are constructed.
 *
 * Rules:
 *   ephemeral -> D1 (globalThis.__SC_D1, set by worker.ts)
 *   durable   -> D1
 *   realtime  -> D1 (fallback when Firebase is not configured)
 *
 * There is no node:sqlite / filesystem path at all. If __SC_D1 is
 * missing we throw a loud, structured error instead of silently falling
 * back to a store that cannot work on Workers.
 */

import { D1EphemeralStore } from "./d1-ephemeral";
import { D1DurableStore } from "./d1-durable";
import { D1RealtimeStore } from "./d1-realtime";

export interface StoreEnv {
  DB?: D1Database;
  HASH_SALT?: string;
  TURNSTILE_SECRET_TOKEN?: string;
  WORKOS_API_KEY?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_COOKIE_PASSWORD?: string;
  ADMIN_ALLOWED_EMAILS?: string;
}

export interface Container {
  ephemeral: D1EphemeralStore;
  durable: D1DurableStore;
  realtime: D1RealtimeStore;
  realtimeKind: "d1";
  env: StoreEnv;
}

declare global {
  // eslint-disable-next-line no-var
  var __SC_D1: D1Database | undefined;
  // eslint-disable-next-line no-var
  var __SC_CONTAINER: Container | undefined;
}

export function getD1(env: StoreEnv): D1Database {
  const db = env.DB ?? globalThis.__SC_D1;
  if (!db) {
    throw new Error(
      "D1 binding `DB` is not available. Check wrangler.jsonc d1_databases and that worker.ts sets globalThis.__SC_D1.",
    );
  }
  return db;
}

export function getContainer(env: StoreEnv): Container {
  const cached = globalThis.__SC_CONTAINER;
  const db = getD1(env);

  // Rebuild if the binding changed (e.g. a new deployment or a test env).
  if (cached && (cached.ephemeral as unknown as { db?: D1Database }).db === db) {
    return cached;
  }

  const realtime = new D1RealtimeStore(db);

  const container: Container = {
    ephemeral: new D1EphemeralStore(db),
    durable: new D1DurableStore(db),
    realtime,
    realtimeKind: "d1",
    env,
  };

  globalThis.__SC_CONTAINER = container;
  return container;
}

export { D1EphemeralStore, D1DurableStore, D1RealtimeStore };
