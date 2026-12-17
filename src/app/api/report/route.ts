import { leaveRoom, participantForToken, partnerOf } from "@/lib/server/room-service";
import { getContainer } from "@/lib/server/container";
import { ApiError } from "@/lib/server/errors";
import { handleRouteError, json, readJson } from "@/lib/server/http";
import { identityHash, saltedHash } from "@/lib/server/hash";
import { newReportRef } from "@/lib/server/ids";
import { LIMITS, REPORT_REASONS, type ReportReason } from "@/lib/types";
import { clampText } from "@/lib/sanitize";

/**
 * Reports the current partner: captures a bounded snapshot of the recent
 * masked messages into the durable store, moves the reporter safely away,
 * and closes the room. Internal details never surface to the reporter.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      roomId?: unknown;
      reconnectToken?: unknown;
      reason?: unknown;
      note?: unknown;
    }>(request);
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const token = typeof body.reconnectToken === "string" ? body.reconnectToken : "";
    const reason = REPORT_REASONS.includes(body.reason as ReportReason) ? (body.reason as ReportReason) : null;
    if (!roomId || !token || !reason) throw new ApiError(400, "This report was incomplete.");

    const { ephemeral, durable, realtime } = getContainer();
    const room = await ephemeral.getRoom(roomId);
    if (!room) throw new ApiError(404, "That conversation has already ended.");
    const participant = participantForToken(room, token);
    if (!participant) throw new ApiError(401, "This room session is not authorized to report.");
    const partner = partnerOf(room, participant.sessionId);
    if (!partner) throw new ApiError(404, "That conversation has already ended.");

    // Reporter identity for rate limiting and snapshot attribution.
    const identity = identityHash(request, participant.sessionId);
    const allowed = await ephemeral.hitRateLimit(`report:${identity}`, 3, 3_600_000, Date.now());
    if (!allowed) throw new ApiError(429, "You have sent several reports recently. Please try again later.");

    // Capture BEFORE the room is purged; already-masked text, bounded window.
    const messages = await realtime.recentMessages(roomId, LIMITS.reportSnapshotMessages);
    const partnerEntry = await ephemeral.getQueueEntry(partner.sessionId);
    const partnerHash = partnerEntry?.identityHash ?? saltedHash(`sid:${partner.sessionId}`);
    const reporterHash = identity;

    const report = await durable.insertReport({
      reportRef: newReportRef(),
      roomId,
      reason,
      note: clampText(body.note, LIMITS.noteLength),
      reporterHash,
      partnerHash,
      messages: messages.map((message) => ({
        authorHash: message.authorId === participant.sessionId ? reporterHash : partnerHash,
        text: message.text,
        sentAt: message.sentAt,
      })),
    });

    // Move the reporter out and close the room cleanly.
    await leaveRoom(roomId, token);
    await ephemeral.deleteQueueEntry(participant.sessionId);

    return json({ status: "ok", reportRef: report.reportRef }, 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
