/**
 * Room lifecycle: creation, live messaging, typing, presence, the reconnect
 * grace window, and clean purges. Every method validates the participant's
 * one-time reconnect token with a timing-safe comparison before acting.
 */

import "server-only";
import {
  LIMITS,
  type ChatMessage,
  type PartnerInfo,
  type RoomCloseReason,
  type RoomEvent,
  type RoomSnapshot,
} from "../types";
import { badRequest, notFound, rateLimited } from "./errors";
import { getContainer } from "./container";
import { clearRoomTimer, getBus, scheduleRoomTimer } from "./bus";
import { newMessageId, newSessionToken } from "./ids";
import { timingSafeEqualHex } from "./hash";
import { excerptForReply, sanitizeMessage } from "../sanitize";
import type { RoomMeta, RoomParticipant } from "../stores/interfaces";
import { notifyUserMessage, DEMO_SESSION_ID } from "./scripted-partner";

export function participantForToken(room: RoomMeta, token: string): RoomParticipant | null {
  for (const participant of room.participants) {
    if (timingSafeEqualHex(participant.token, token)) return participant;
  }
  return null;
}

export function partnerOf(room: RoomMeta, sessionId: string): RoomParticipant | null {
  return room.participants.find((p) => p.sessionId !== sessionId) ?? null;
}

export function partnerInfoFor(room: RoomMeta, viewerSessionId: string): PartnerInfo {
  const other = partnerOf(room, viewerSessionId);
  return {
    label: other && other.sessionId === DEMO_SESSION_ID ? "Scripted partner" : "Stranger",
    sharedTags: room.sharedTags,
    region: room.region,
    language: room.language,
  };
}

export interface CreateRoomInput {
  /** The exact room id already written into the winning claim row. */
  roomId: string;
  a: { sessionId: string; identityHash: string };
  b: { sessionId: string; identityHash: string };
  context: { sharedTags: RoomMeta["sharedTags"]; region: RoomMeta["region"]; language: RoomMeta["language"] };
}

export async function createRoom(input: CreateRoomInput): Promise<{ room: RoomMeta; tokenA: string; tokenB: string }> {
  const { ephemeral, realtime } = getContainer();
  const roomId = input.roomId;
  const tokenA = newSessionToken();
  const tokenB = newSessionToken();
  const room: RoomMeta = {
    roomId,
    participants: [
      { sessionId: input.a.sessionId, role: "a", token: tokenA, online: false, leftAt: null },
      { sessionId: input.b.sessionId, role: "b", token: tokenB, online: false, leftAt: null },
    ],
    state: "live",
    createdAt: Date.now(),
    graceUntil: null,
    closedAt: null,
    closedReason: null,
    sharedTags: input.context.sharedTags,
    region: input.context.region,
    language: input.context.language,
  };
  await ephemeral.createRoom(room);
  await realtime.createRoom(roomId, input.a.sessionId, input.b.sessionId);
  return { room, tokenA, tokenB };
}

/** Reads a full snapshot for a participant (also used by SSE hydration). */
export async function snapshotFor(room: RoomMeta, sessionId: string): Promise<RoomSnapshot> {
  const { realtime } = getContainer();
  const partner = partnerOf(room, sessionId);
  return {
    roomId: room.roomId,
    partner: partnerInfoFor(room, sessionId),
    messages: await realtime.recentMessages(room.roomId, LIMITS.reportSnapshotMessages),
    partnerOnline: partner?.online ?? false,
    graceUntil: room.state === "grace" ? room.graceUntil : null,
  };
}

/** Marks a participant back online and clears any pending grace timer. */
export async function markOnline(room: RoomMeta, sessionId: string): Promise<void> {
  const { ephemeral, bus, realtime } = getContainer();
  await ephemeral.setParticipantOnline(room.roomId, sessionId, true);
  await realtime.setPresence(room.roomId, sessionId, true);
  if (room.state === "grace") {
    clearRoomTimer(room.roomId);
    await ephemeral.setRoomState(room.roomId, "live", null);
    await realtime.setRoomFlags(room.roomId, "live", null);
    bus.publish(room.roomId, { type: "presence", partnerOnline: true }, { excludeSessionId: sessionId });
    bus.publish(room.roomId, { type: "grace", graceUntil: null });
  }
}

/** A stream closed: enter the grace window; the timer purges if they stay gone. */
export async function handleStreamClosed(roomId: string, sessionId: string): Promise<void> {
  const { ephemeral, bus, realtime } = getContainer();
  const room = await ephemeral.getRoom(roomId);
  if (!room || room.state === "closed") return;
  const participant = room.participants.find((p) => p.sessionId === sessionId);
  if (!participant || participant.leftAt !== null) return;

  await ephemeral.setParticipantOnline(roomId, sessionId, false);
  await realtime.setPresence(roomId, sessionId, false);
  const graceUntil = Date.now() + LIMITS.gracePeriodMs;
  await ephemeral.setRoomState(roomId, "grace", graceUntil);
  await realtime.setRoomFlags(roomId, "grace", graceUntil);
  bus.publish(roomId, { type: "grace", graceUntil });
  scheduleRoomTimer(roomId, LIMITS.gracePeriodMs, () => {
    void closeAndPurge(roomId, "grace-expired");
  });
}

/** Sends one sanitized message and fans it out to both participants. */
export async function appendMessage(
  room: RoomMeta,
  participant: RoomParticipant,
  rawText: unknown,
  replyToId: unknown,
): Promise<ChatMessage> {
  const { realtime, bus, ephemeral } = getContainer();
  const allowed = await ephemeral.hitRateLimit(`msg:${participant.sessionId}`, 8, 10_000, Date.now());
  if (!allowed) {
    throw rateLimited();
  }
  const text = sanitizeMessage(rawText);
  if (text.length === 0) throw badRequest("Type a message before sending.");

  let replyTo: ChatMessage["replyTo"];
  if (typeof replyToId === "string" && replyToId.length > 0 && replyToId.length <= 64) {
    const history = await realtime.recentMessages(room.roomId, LIMITS.reportSnapshotMessages);
    const parent = history.find((message) => message.id === replyToId);
    if (parent) replyTo = { id: parent.id, excerpt: excerptForReply(parent.text) };
  }

  const message: ChatMessage = {
    id: newMessageId(),
    authorId: participant.sessionId,
    text,
    replyTo,
    sentAt: Date.now(),
  };
  await realtime.appendMessage(room.roomId, message);
  bus.publish(room.roomId, { type: "message", message });

  const partner = partnerOf(room, participant.sessionId);
  if (partner && partner.sessionId === DEMO_SESSION_ID) {
    notifyUserMessage(room.roomId, message);
  }
  return message;
}

/** Best-effort typing signal; silently drops abusive cadence. */
export async function setTyping(room: RoomMeta, participant: RoomParticipant, isTyping: boolean): Promise<void> {
  const { realtime, bus, ephemeral } = getContainer();
  const allowed = await ephemeral.hitRateLimit(`typing:${participant.sessionId}`, 20, 10_000, Date.now());
  if (!allowed) return;
  const until = Date.now() + 4_000;
  if (isTyping) {
    await realtime.setTyping(room.roomId, participant.sessionId, until);
  } else {
    await realtime.clearTyping(room.roomId, participant.sessionId);
  }
  bus.publish(
    room.roomId,
    { type: "typing", fromPartner: true, until: isTyping ? until : 0 },
    { excludeSessionId: participant.sessionId },
  );
}

/**
 * Closes the room and purges every trace of it: D1 rows, live messages,
 * typing state, bus subscriptions, and pending timers. The remaining
 * participant receives a final closed event before the purge.
 */
export async function closeAndPurge(roomId: string, reason: RoomCloseReason): Promise<void> {
  const { ephemeral, realtime, bus } = getContainer();
  clearRoomTimer(roomId);
  const room = await ephemeral.getRoom(roomId);
  if (room) {
    await ephemeral.setRoomState(roomId, "closed", null);
    await realtime.setRoomFlags(roomId, "closed", null);
  }
  bus.publish(roomId, { type: "closed", reason });
  bus.dropRoom(roomId);
  await realtime.deleteRoom(roomId);
  await ephemeral.deleteRoom(roomId);
}

/** Explicit leave: Next stranger, Close, or the move-away after a report. */
export async function leaveRoom(roomId: string, token: string): Promise<void> {
  const { ephemeral } = getContainer();
  const room = await ephemeral.getRoom(roomId);
  if (!room) return;
  const participant = participantForToken(room, token);
  if (!participant) throw notFound("That room is no longer available.");
  await closeAndPurge(roomId, "partner-left");
}

export { getBus };
export type { RoomEvent };
