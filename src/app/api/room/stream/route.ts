import {
  handleStreamClosed,
  markOnline,
  participantForToken,
  snapshotFor,
} from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json } from "@/lib/server/http";
import type { RoomEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Live room event stream (SSE). Presence is tied to this connection: when it
 * drops, the server starts the reconnect grace window and, if the
 * participant never returns, purges the room. Same-origin only, and the
 * participant's one-time token is validated before any event is sent.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const roomId = url.searchParams.get("roomId") ?? "";
    const token = url.searchParams.get("token") ?? "";
    if (!roomId || !token) throw new ApiError(400, "This stream request was incomplete.");

    const { ephemeral, bus, realtime } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room || room.state === "closed") {
      return json({ status: "error", error: "That conversation has ended." }, 404);
    }
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized to listen.");

    const sessionId = participant.sessionId;
    const encoder = new TextEncoder();
    // In production the Firebase REST stream is the cross-isolate event
    // source; in the sandbox the in-memory bus is. Both yield RoomEvents.
    const firebaseStream = realtime.streamRoom ? realtime.streamRoom(roomId, sessionId) : null;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const write = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        };
        const send = (event: RoomEvent) => write(`data: ${JSON.stringify(event)}\n\n`);

        // Presence: connecting marks the participant online and cancels any
        // pending grace timer from an earlier dropped connection.
        await markOnline(room, sessionId);
        const fresh = await ephemeral.getRoom(roomId);
        if (fresh) {
          send({ type: "snapshot", snapshot: await snapshotFor(fresh, sessionId) });
        }

        const heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
        const unsubscribe = firebaseStream
          ? () => undefined
          : bus.subscribe(roomId, { sessionId, send });

        // Fan the Firebase stream into this response when configured.
        const pump = async () => {
          if (!firebaseStream) return;
          try {
            for await (const event of firebaseStream) {
              if (closed) break;
              send(event);
            }
            // The upstream stream ended (room deleted): treat as closed.
            if (!closed) send({ type: "closed", reason: "partner-left" });
          } catch {
            // A broken upstream is surfaced as a closed room, never a hang.
            if (!closed) send({ type: "closed", reason: "grace-expired" });
          }
        };
        void pump();

        const cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          unsubscribe();
          try {
            controller.close();
          } catch {
            // already closed by the platform
          }
          void handleStreamClosed(roomId, sessionId);
        };
        request.signal.addEventListener("abort", cleanup);
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
