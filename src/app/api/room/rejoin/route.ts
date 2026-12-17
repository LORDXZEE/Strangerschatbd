import {
  markOnline,
  participantForToken,
  snapshotFor,
} from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/**
 * Reconnects a returning tab within the grace window: validates the
 * one-time reconnect token, restores the room state, and returns the full
 * snapshot so no message is duplicated or lost.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ roomId?: unknown; reconnectToken?: unknown }>(request);
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const token = typeof body.reconnectToken === "string" ? body.reconnectToken : "";
    if (!roomId || !token) throw new ApiError(400, "This reconnect request was incomplete.");

    const { ephemeral } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room || room.state === "closed") {
      return json({ status: "gone" }, 200);
    }
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized to reconnect.");

    await markOnline(room, participant.sessionId);
    const fresh = await ephemeral.getRoom(roomId);
    const snapshot = await snapshotFor(fresh ?? room, participant.sessionId);
    return json({ status: "ok", snapshot }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
