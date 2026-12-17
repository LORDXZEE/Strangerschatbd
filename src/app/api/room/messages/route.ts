import { appendMessage, participantForToken } from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/**
 * Sends one message. Sanitization, masking, and flood limits run here on
 * the server before the write, no matter what the client did.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      roomId?: unknown;
      reconnectToken?: unknown;
      text?: unknown;
      replyTo?: unknown;
    }>(request);
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const token = typeof body.reconnectToken === "string" ? body.reconnectToken : "";
    if (!roomId || !token) throw new ApiError(400, "This send request was incomplete.");

    const { ephemeral } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room || room.state === "closed") {
      return json({ status: "error", error: "That conversation has ended." }, 404);
    }
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized to send.");

    const message = await appendMessage(room, participant, body.text, body.replyTo);
    return json({ status: "ok", message }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
