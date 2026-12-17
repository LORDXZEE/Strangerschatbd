import { participantForToken, setTyping } from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";

/** Debounced typing signal from a room participant. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      roomId?: unknown;
      reconnectToken?: unknown;
      isTyping?: unknown;
    }>(request);
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const token = typeof body.reconnectToken === "string" ? body.reconnectToken : "";
    if (!roomId || !token) throw new ApiError(400, "This request was incomplete.");

    const { ephemeral } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room || room.state === "closed") return json({ status: "ok" }, 200);
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized.");

    await setTyping(room, participant, body.isTyping === true);
    return json({ status: "ok" }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
