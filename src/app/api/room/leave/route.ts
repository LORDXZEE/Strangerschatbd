import { leaveRoom, participantForToken } from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Leaves a room on purpose: Next stranger, Close, or after a report. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      roomId?: unknown;
      reconnectToken?: unknown;
      reason?: unknown;
    }>(request);
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const token = typeof body.reconnectToken === "string" ? body.reconnectToken : "";
    const reason = body.reason === "skip" || body.reason === "report" || body.reason === "left" ? body.reason : "left";
    if (!roomId || !token) throw new ApiError(400, "This request was incomplete.");

    const { ephemeral } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room) return json({ status: "ok" }, 200);
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized to leave.");

    // Rapid skip cycling is throttled separately from messaging.
    if (reason === "skip") {
      const allowed = await ephemeral.hitRateLimit(`skip:${participant.sessionId}`, 10, 300_000, Date.now());
      if (!allowed) throw new ApiError(429, "You are skipping conversations very quickly. Please take a short break.");
    }

    await leaveRoom(roomId, token);
    await ephemeral.deleteQueueEntry(participant.sessionId);
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
