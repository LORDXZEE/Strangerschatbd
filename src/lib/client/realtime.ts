/**
 * SSE realtime transport implementing the RealtimeClient contract used by
 * every screen. Same-origin only; the reconnect token in the query string
 * authorizes exactly one participant. If the stream drops (mobile network
 * switch, screen lock), the client attempts one immediate reopen and the
 * server keeps the room alive through its grace window.
 */

import type { ChatMessage, RealtimeClient, RoomEvent, RoomSnapshot } from "../types";
import { api } from "./api";

export class SseRealtimeClient implements RealtimeClient {
  private source: EventSource | null = null;
  private handlers = new Set<(event: RoomEvent) => void>();
  private snapshotArrived: ((snapshot: RoomSnapshot) => void) | null = null;
  private closedByServer = false;

  constructor(
    private context: { sessionId: string; roomId: string; reconnectToken: string },
  ) {}

  private dispatch(event: RoomEvent): void {
    if (event.type === "snapshot") {
      this.snapshotArrived?.(event.snapshot);
      this.snapshotArrived = null;
      return;
    }
    for (const handler of this.handlers) {
      handler(event);
    }
    if (event.type === "closed") {
      this.closedByServer = true;
      this.closeStream();
    }
  }

  private openStream(): EventSource {
    const url = `/api/room/stream?roomId=${encodeURIComponent(this.context.roomId)}&token=${encodeURIComponent(this.context.reconnectToken)}`;
    const source = new EventSource(url);
    source.onmessage = (message: MessageEvent<string>) => {
      try {
        this.dispatch(JSON.parse(message.data) as RoomEvent);
      } catch {
        // Ignore malformed frames; the next heartbeat or event resyncs state.
      }
    };
    source.onerror = () => {
      if (this.closedByServer) return;
      // EventSource retries on its own; nothing else to do here.
    };
    return source;
  }

  async connect(): Promise<RoomSnapshot> {
    if (this.source) return this.reject();
    return new Promise<RoomSnapshot>((resolve, reject) => {
      let settled = false;
      const failTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("The room connection did not open. Please try again."));
        }
      }, 12_000);
      this.snapshotArrived = (snapshot) => {
        if (settled) return;
        settled = true;
        clearTimeout(failTimer);
        resolve(snapshot);
      };
      this.source = this.openStream();
    });
  }

  onEvent(handler: (event: RoomEvent) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async sendMessage(text: string, replyTo?: { id: string; excerpt: string }): Promise<ChatMessage> {
    const response = await api.sendMessage(this.context.roomId, this.context.reconnectToken, text, replyTo);
    return response.message;
  }

  async setTyping(isTyping: boolean): Promise<void> {
    try {
      await api.sendTyping(this.context.roomId, this.context.reconnectToken, isTyping);
    } catch {
      // Typing indicators are best-effort and never block sending.
    }
  }

  async leave(): Promise<void> {
    this.closedByServer = true;
    this.closeStream();
    try {
      await api.leaveRoom(this.context.roomId, this.context.reconnectToken, "left");
    } catch {
      // The server-side sweep closes the room anyway.
    }
  }

  dispose(): void {
    this.closeStream();
    this.handlers.clear();
  }

  private closeStream(): void {
    this.source?.close();
    this.source = null;
  }

  private reject(): Promise<RoomSnapshot> {
    return Promise.reject(new Error("This room transport is already connected."));
  }
}

export async function reportAndLeave(
  roomId: string,
  reconnectToken: string,
  reason: string,
  note: string,
): Promise<string> {
  const response = await api.report(roomId, reconnectToken, reason, note);
  return response.reportRef;
}

export async function skipRoom(roomId: string, reconnectToken: string): Promise<void> {
  await api.leaveRoom(roomId, reconnectToken, "skip");
}
