/**
 * Store contracts. Every external service sits behind one of these interfaces,
 * so the sandbox (SQLite twins) and production (Cloudflare D1, Firebase RTDB
 * REST, Neon HTTP) are interchangeable without touching routes or matching
 * logic.
 */

import "server-only";
import type {
  AppealRecord,
  BanRecord,
  ChatMessage,
  InterestTag,
  Language,
  Region,
  ReportReason,
  ReportRecord,
  RoomEvent,
} from "../types";

/* ---------- Ephemeral state (Cloudflare D1 in production) ---------- */

export type QueueStatus = "waiting" | "matched" | "left";

export interface QueueEntry {
  sessionId: string;
  status: QueueStatus;
  tags: InterestTag[];
  region: Region;
  language: Language;
  joinedAt: number;
  matchedRoom: string | null;
  identityHash: string;
  lastSeen: number;
}

export interface RoomMeta {
  roomId: string;
  /** Live room participant rows, including raw one-time reconnect tokens. */
  participants: RoomParticipant[];
  state: "live" | "grace" | "closed";
  createdAt: number;
  graceUntil: number | null;
  closedAt: number | null;
  closedReason: string | null;
  /** Shared context used to render the partner header on rejoin. */
  sharedTags: InterestTag[];
  region: Region;
  language: Language;
}

export interface RoomParticipant {
  sessionId: string;
  role: "a" | "b";
  token: string;
  online: boolean;
  leftAt: number | null;
}

export interface EphemeralStore {
  /* Queue */
  insertWaiting(entry: QueueEntry): Promise<void>;
  /**
   * Finds a claimable waiting entry. Compatibility rules:
   *  - language: "any" is compatible with everything, else exact match
   *  - region: "worldwide" is compatible with everything, else exact match
   *  - tags: strict pass requires at least one shared tag; the broad pass may
   *    only claim entries that have waited past the widen window (or that
   *    selected no tags at all)
   */
  findCandidate(
    prefs: { tags: InterestTag[]; region: Region; language: Language },
    excludeSessionId: string,
    mode: "strict" | "broad",
    now: number,
  ): Promise<QueueEntry | null>;
  /** Conditional atomic claim; exactly one caller wins under concurrency. */
  claimForMatch(sessionId: string, roomId: string): Promise<boolean>;
  /** Upserts the caller's own row as matched after winning a claim. */
  markSelfMatched(entry: QueueEntry): Promise<void>;
  getQueueEntry(sessionId: string): Promise<QueueEntry | null>;
  /** Keeps a waiting entry alive while the client polls. */
  touchQueueEntry(sessionId: string, now: number): Promise<void>;
  deleteQueueEntry(sessionId: string): Promise<void>;
  /** Removes abandoned waiting entries and expired rate windows. */
  sweepStale(now: number): Promise<number>;

  /* Rooms */
  createRoom(room: RoomMeta): Promise<void>;
  getRoom(roomId: string): Promise<RoomMeta | null>;
  setRoomState(roomId: string, state: RoomMeta["state"], graceUntil: number | null): Promise<void>;
  setParticipantOnline(roomId: string, sessionId: string, online: boolean): Promise<void>;
  markParticipantLeft(roomId: string, sessionId: string, reason: string, now: number): Promise<void>;
  deleteRoom(roomId: string): Promise<void>;

  /* Rate limiting: fixed windows, returns false when over the limit */
  hitRateLimit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean>;
}

/* ---------- Live room payload (Firebase RTDB in production) ---------- */

export interface RealtimeStore {
  createRoom(roomId: string, sessionIdA: string, sessionIdB: string): Promise<void>;
  appendMessage(roomId: string, message: ChatMessage): Promise<void>;
  recentMessages(roomId: string, limit: number): Promise<ChatMessage[]>;
  setTyping(roomId: string, sessionId: string, until: number): Promise<void>;
  clearTyping(roomId: string, sessionId: string): Promise<void>;
  readTyping(roomId: string, excludeSessionId: string, now: number): Promise<number | null>;
  deleteRoom(roomId: string): Promise<void>;
  /** Mirrors participant liveness so other worker isolates can see it. */
  setPresence(roomId: string, sessionId: string, online: boolean): Promise<void>;
  /** Mirrors the grace state for the same reason. */
  setRoomFlags(roomId: string, state: "live" | "grace" | "closed", graceUntil: number | null): Promise<void>;
  /**
   * Server-side stream of room events for the SSE transport in production;
   * the sandbox uses the in-memory bus instead. Yields normalized events,
   * already filtered to exclude the viewer's own typing.
   */
  streamRoom?(roomId: string, viewerSessionId: string): AsyncIterable<RoomEvent>;
}

/* ---------- Durable moderation state (Neon in production) ---------- */

export interface ReportInsert {
  reportRef: string;
  roomId: string;
  reason: ReportReason;
  note: string;
  reporterHash: string;
  partnerHash: string;
  /** Already-masked, bounded message window from the live room. */
  messages: Array<{ authorHash: string; text: string; sentAt: number }>;
}

export interface DurableStore {
  insertReport(report: ReportInsert): Promise<ReportRecord>;
  listReports(): Promise<ReportRecord[]>;
  getReport(reportId: string): Promise<(ReportRecord & { reporterHash: string; partnerHash: string }) | null>;
  getReportMessages(reportId: string): Promise<Array<{ authorHash: string; text: string; sentAt: number }>>;
  setReportStatus(reportId: string, status: ReportRecord["status"]): Promise<void>;

  insertBan(identifierHash: string, reason: string, banId: string, durationMs: number | null, now: number): Promise<BanRecord>;
  findActiveBan(identifierHashes: string[], now: number): Promise<BanRecord | null>;
  getBanByBanId(banId: string): Promise<BanRecord | null>;
  listBans(): Promise<BanRecord[]>;
  revokeBan(banId: string, now: number): Promise<void>;

  insertAppeal(input: { banId: string; note: string; contact: string | null; ipHash: string }): Promise<AppealRecord>;
  listAppeals(): Promise<AppealRecord[]>;
  setAppealStatus(appealId: string, status: AppealRecord["status"]): Promise<void>;
}
