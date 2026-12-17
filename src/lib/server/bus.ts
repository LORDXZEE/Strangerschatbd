/**
 * In-memory room event bus driving the SSE transport. One instance per server
 * process, cached on globalThis so hot reloads do not orphan subscribers.
 * In production this role is filled by Firebase RTDB; the bus remains the
 * zero-dependency fallback used by the sandbox and the SSE bridge.
 */

import "server-only";
import type { RoomEvent } from "../types";

export interface RoomSubscription {
  sessionId: string;
  send: (event: RoomEvent) => void;
}

export class RoomBus {
  private rooms = new Map<string, Set<RoomSubscription>>();

  subscribe(roomId: string, subscription: RoomSubscription): () => void {
    let set = this.rooms.get(roomId);
    if (!set) {
      set = new Set();
      this.rooms.set(roomId, set);
    }
    set.add(subscription);
    return () => {
      const current = this.rooms.get(roomId);
      if (!current) return;
      current.delete(subscription);
      if (current.size === 0) this.rooms.delete(roomId);
    };
  }

  publish(roomId: string, event: RoomEvent, options?: { excludeSessionId?: string }): void {
    const set = this.rooms.get(roomId);
    if (!set) return;
    for (const subscription of [...set]) {
      if (options?.excludeSessionId && subscription.sessionId === options.excludeSessionId) continue;
      try {
        subscription.send(event);
      } catch {
        // A dead subscriber cleans itself up via its own unsubscribe hook.
        set.delete(subscription);
      }
    }
  }

  onlineCount(roomId: string): number {
    return this.rooms.get(roomId)?.size ?? 0;
  }

  dropRoom(roomId: string): void {
    this.rooms.delete(roomId);
  }
}

const CACHE = globalThis as unknown as { __scBus?: RoomBus };

export function getBus(): RoomBus {
  if (!CACHE.__scBus) CACHE.__scBus = new RoomBus();
  return CACHE.__scBus;
}

/** Grace-period timers, also process-global for reload safety. */
const TIMERS = globalThis as unknown as { __scTimers?: Map<string, ReturnType<typeof setTimeout>> };

export function scheduleRoomTimer(roomId: string, ms: number, fire: () => void): void {
  clearRoomTimer(roomId);
  if (!TIMERS.__scTimers) TIMERS.__scTimers = new Map();
  const timer = setTimeout(() => {
    TIMERS.__scTimers?.delete(roomId);
    fire();
  }, ms);
  if (typeof timer === "object" && "unref" in timer) {
    (timer as { unref: () => void }).unref();
  }
  TIMERS.__scTimers.set(roomId, timer);
}

export function clearRoomTimer(roomId: string): void {
  const existing = TIMERS.__scTimers?.get(roomId);
  if (existing) {
    clearTimeout(existing);
    TIMERS.__scTimers?.delete(roomId);
  }
}
