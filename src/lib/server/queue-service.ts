/**
 * Matchmaking orchestration: ban checks, Turnstile admission, rate limits,
 * claim-based atomic pairing, and queue polling. Two users can never be
 * double-matched or orphaned mid-match because every claim is a conditional
 * SQL update with exactly one winner.
 */

import "server-only";
import { LIMITS, type InterestTag, type JoinPreferences, type JoinStatus, type MatchInfo, type QueuePoll } from "../types";
import { badRequest, rateLimited } from "./errors";
import { getRuntime } from "./env";
import { getContainer } from "./container";
import { identityHash, ipHash } from "./hash";
import { verifyTurnstile } from "../security/turnstile";
import { sanitizeLanguage, sanitizeRegion, sanitizeTags } from "../sanitize";
import { createRoom, partnerInfoFor } from "./room-service";
import { attachScript, DEMO_SESSION_ID } from "./scripted-partner";
import { newRoomId } from "./ids";
import type { QueueEntry } from "../stores/interfaces";

const SESSION_ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

export interface JoinInput {
  sessionId?: unknown;
  tags?: unknown;
  region?: unknown;
  language?: unknown;
  turnstileToken?: unknown;
}

function intersection(a: InterestTag[], b: InterestTag[]): InterestTag[] {
  const set = new Set(b);
  return a.filter((tag) => set.has(tag));
}

function effectiveRegion(a: string, b: string): "worldwide" | "bangladesh" {
  return a === "bangladesh" && b === "bangladesh" ? "bangladesh" : "worldwide";
}

function effectiveLanguage(a: string, b: string): "any" | "bangla" | "english" {
  if (a === b) return a as "any" | "bangla" | "english";
  return "any";
}

export async function joinQueue(request: Request, input: JoinInput): Promise<JoinStatus> {
  const now = Date.now();
  const { ephemeral, durable } = getContainer();

  const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
  if (!SESSION_ID_RE.test(sessionId)) {
    throw badRequest("This session could not be started. Please reload the page.");
  }
  const prefs: JoinPreferences = {
    tags: sanitizeTags(input.tags),
    region: sanitizeRegion(input.region),
    language: sanitizeLanguage(input.language),
  };

  // Bot protection: verified server-side whenever Turnstile is configured.
  await verifyTurnstile(typeof input.turnstileToken === "string" ? input.turnstileToken : undefined, request);

  const identity = identityHash(request, sessionId);
  const ip = ipHash(request);

  // Flood guard on queue joins.
  const joinAllowed = await ephemeral.hitRateLimit(`join:${identity}`, 6, 600_000, now);
  if (!joinAllowed) {
    throw rateLimited("You have joined a lot of conversations quickly. Please wait a few minutes.");
  }

  // Ban check: identity-level first, then network-level.
  const ban = await durable.findActiveBan([identity, ip], now);
  if (ban) {
    return { status: "banned", banId: ban.banId, until: ban.expiresAt };
  }

  // Opportunistic sweep keeps abandoned entries out of the queue.
  await ephemeral.sweepStale(now);

  // Idempotent re-join while already waiting or matched.
  const existing = await ephemeral.getQueueEntry(sessionId);
  if (existing?.status === "matched" && existing.matchedRoom) {
    const room = await ephemeral.getRoom(existing.matchedRoom);
    if (room && room.state !== "closed") {
      const mine = room.participants.find((p) => p.sessionId === sessionId);
      if (mine) {
        return {
          status: "matched",
          roomId: room.roomId,
          reconnectToken: mine.token,
          partner: partnerInfoFor(room, sessionId),
        };
      }
    }
  }

  const entry: QueueEntry = {
    sessionId,
    status: "waiting",
    tags: prefs.tags,
    region: prefs.region,
    language: prefs.language,
    joinedAt: now,
    matchedRoom: null,
    identityHash: identity,
    lastSeen: now,
  };

  // Up to three claim attempts to survive concurrent racers.
  for (let attempt = 0; attempt < 3; attempt++) {
    // Strict pass first when tags were selected, then the broadened pass.
    const target =
      (prefs.tags.length > 0
        ? await ephemeral.findCandidate(prefs, sessionId, "strict", now)
        : null) ??
      (await ephemeral.findCandidate(prefs, sessionId, "broad", now));
    if (!target) break;

    const context = {
      sharedTags: intersection(prefs.tags, target.tags),
      region: effectiveRegion(prefs.region, target.region),
      language: effectiveLanguage(prefs.language, target.language),
    };
    // Room id is minted before the claim so the claim's conditional update
    // can write it directly.
    const roomId = newRoomId();
    const won = await ephemeral.claimForMatch(target.sessionId, roomId);
    if (!won) continue; // someone else claimed this entry first

    const created = await createRoom({
      roomId,
      a: { sessionId: target.sessionId, identityHash: target.identityHash },
      b: { sessionId, identityHash: identity },
      context,
    });
    entry.status = "matched";
    entry.matchedRoom = roomId;
    await ephemeral.markSelfMatched(entry);

    return {
      status: "matched",
      roomId,
      reconnectToken: created.tokenB,
      partner: {
        label: "Stranger",
        sharedTags: context.sharedTags,
        region: context.region,
        language: context.language,
      },
    };
  }

  await ephemeral.insertWaiting(entry);
  return { status: "queued", sessionId };
}

export async function pollQueue(sessionId: unknown): Promise<QueuePoll> {
  const now = Date.now();
  const { ephemeral } = getContainer();

  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) {
    throw badRequest("This session could not be read. Please reload the page.");
  }

  const entry = await ephemeral.getQueueEntry(sessionId);
  if (!entry) return { status: "gone" };
  await ephemeral.touchQueueEntry(sessionId, now);

  if (entry.status === "matched" && entry.matchedRoom) {
    const room = await ephemeral.getRoom(entry.matchedRoom);
    if (!room || room.state === "closed") {
      await ephemeral.deleteQueueEntry(sessionId);
      return { status: "gone" };
    }
    const mine = room.participants.find((p) => p.sessionId === sessionId);
    if (mine) {
      return {
        status: "matched",
        roomId: room.roomId,
        reconnectToken: mine.token,
        partner: partnerInfoFor(room, sessionId),
      };
    }
  }

  const waitedMs = now - entry.joinedAt;
  return {
    status: "waiting",
    waitedMs,
    widened: entry.tags.length > 0 && waitedMs >= LIMITS.widenAfterMs,
  };
}

export async function leaveQueue(sessionId: unknown): Promise<void> {
  const { ephemeral } = getContainer();
  if (typeof sessionId !== "string") return;
  await ephemeral.deleteQueueEntry(sessionId);
}

/** Opens a clearly labeled practice room with the scripted partner. */
export async function startPractice(
  request: Request,
  input: { sessionId?: unknown; region?: unknown; language?: unknown },
): Promise<{ status: "matched" } & MatchInfo | { status: "banned"; banId: string; until: number | null }> {
  const runtime = getRuntime();
  if (!runtime.demoPartner) {
    throw badRequest("Practice conversations are not available on this server.");
  }
  const now = Date.now();
  const { ephemeral, durable } = getContainer();

  const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
  if (!SESSION_ID_RE.test(sessionId)) {
    throw badRequest("This session could not be started. Please reload the page.");
  }
  const identity = identityHash(request, sessionId);
  const allowed = await ephemeral.hitRateLimit(`practice:${identity}`, 3, 3_600_000, now);
  if (!allowed) throw badRequest("You have opened enough practice rooms. Please come back later.");

  // Restricted sessions do not get practice rooms either.
  const ban = await durable.findActiveBan([identity], now);
  if (ban) {
    return { status: "banned", banId: ban.banId, until: ban.expiresAt };
  }

  const region = sanitizeRegion(input.region);
  const language = sanitizeLanguage(input.language);
  const sharedTags: InterestTag[] = [];

  const created = await createRoom({
    roomId: newRoomId(),
    a: { sessionId, identityHash: identity },
    b: { sessionId: DEMO_SESSION_ID, identityHash: "demo" },
    context: { sharedTags, region, language },
  });
  attachScript(created.room.roomId, sessionId);
  return {
    status: "matched",
    roomId: created.room.roomId,
    reconnectToken: created.tokenA,
    partner: { label: "Scripted partner", sharedTags, region, language },
  };
}
