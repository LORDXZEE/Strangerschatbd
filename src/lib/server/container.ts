/**
 * Composition root. Chooses the sandbox adapters (node:sqlite twins) or the
 * production adapters (D1 binding, Firebase RTDB REST, Neon HTTP) based on
 * the environment. Routes and services only ever see the interfaces.
 */

import "server-only";
import { getRuntime } from "./env";
import { getBus, type RoomBus } from "./bus";
import { SqliteEphemeralStore, SqliteRealtimeStore } from "../stores/sqlite-ephemeral";
import { SqliteDurableStore } from "../stores/sqlite-durable";
import { NeonDurableStore } from "../stores/neon";
import { createFirebaseAdminStore } from "../stores/firebase-admin";
import { D1EphemeralStore } from "../stores/d1";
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
  __SC_D1?: Parameters<typeof D1EphemeralStore.from>[0];
};

export function getContainer(): Container {
  if (CACHE.__scContainer) return CACHE.__scContainer;

  const runtime = getRuntime();
  const bus = getBus();
  const fb = runtime.firebase;

  const ephemeral: EphemeralStore = WORKERS_GLOBALS.__SC_D1
    ? D1EphemeralStore.from(WORKERS_GLOBALS.__SC_D1)
    : new SqliteEphemeralStore();

  const realtime: RealtimeStore =
    fb && fb.projectId && fb.clientEmail && fb.privateKey
      ? createFirebaseAdminStore({
          projectId: fb.projectId,
          clientEmail: fb.clientEmail,
          privateKey: fb.privateKey,
          dbUrl: fb.dbUrl,
        })
      : new SqliteRealtimeStore();

  const durable: DurableStore = runtime.neonUrl
    ? new NeonDurableStore(runtime.neonUrl)
    : new SqliteDurableStore();

  const container: Container = {
    ephemeral,
    realtime,
    durable,
    bus,
    firebaseEnabled: Boolean(fb?.projectId && fb?.clientEmail && fb?.privateKey),
  };
  CACHE.__scContainer = container;
  return container;
}
