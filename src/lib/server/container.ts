/** Composition root. Selects production adapters based on available bindings.
 * In production on Cloudflare Workers, D1 (`__SC_D1`) is the single source of
 * truth for ephemeral matchmaking state and durable moderation data. There are
 * no node:sqlite, no Firebase RTDB, and no Neon HTTP fallbacks: if the D1
 * binding is absent the error is loud and structured, never a silent crash.
 */

import "server-only";
import { getRuntime } from "./env";
import { getBus, type RoomBus } from "./bus";
import type { DurableStore, EphemeralStore, RealtimeStore } from "../stores/interfaces";

export interface Container {
  ephemeral: EphemeralStore;
  realtime: RealtimeStore;
  durable: DurableStore;
  bus: RoomBus;
  firebaseEnabled: boolean;
}

const CACHE = globalThis as unknown as { __scContainer?: Container };

/** Injected by the Cloudflare Workers glue (see docs/DEPLOYMENT.md). */
const WORKERS_GLOBALS = globalThis as unknown as {
  __SC_D1?: D1Database;
};

export function getContainer(): Container {
  if (CACHE.__scContainer) return CACHE.__scContainer;

  const bus = getBus();

  // --- Ephemeral: D1 only. If the binding is missing we throw so the
  //     worker start-up fails fast with a clear structured error instead of
  //     silently falling into an unenv not-implemented crash. ---
  if (!WORKERS_GLOBALS.__SC_D1) {
    throw new Error(
      "INTERNAL: D1 binding (__SC_D1) is not configured. " +
        "This worker cannot start without the Cloudflare D1 database binding.",
    );
  }

  const ephemeral: EphemeralStore = (await import("../stores/d1")).D1EphemeralStore.from(
    WORKERS_GLOBALS.__SC_D1,
  );

  // --- Realtime: D1-only fallback (no Firebase, no node:sqlite). ---
  // The D1 realtime store covers live_messages, typing_state, and room presence.
  const realtime: RealtimeStore = new (await import("../stores/d1-realtime"))
    .D1RealtimeStore(WORKERS_GLOBALS.__SC_D1);

  // --- Durable: D1-only. Moderation tables (bans, appeals, reports) live in D1. ---
  const durable: DurableStore = new (await import("../stores/d1-durable"))
    .D1DurableStore(WORKERS_GLOBALS.__SC_D1);

  const container: Container = {
    ephemeral,
    realtime,
    durable,
    bus,
    firebaseEnabled: false,
  };
  CACHE.__scContainer = container;
  return container;
}
