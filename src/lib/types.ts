/**
 * Domain types shared between the client and the server.
 * Pure TypeScript: no Node or browser APIs here so both bundles can import it.
 */

/* ---------- Whitelists ---------- */

export const INTEREST_TAGS = [
  "coding",
  "gaming",
  "anime",
  "study",
  "music",
  "vent",
] as const;
export type InterestTag = (typeof INTEREST_TAGS)[number];

export const REGIONS = ["worldwide", "bangladesh"] as const;
export type Region = (typeof REGIONS)[number];

export const LANGUAGES = ["any", "bangla", "english"] as const;
export type Language = (typeof LANGUAGES)[number];

/* ---------- Limits (enforced server-side, mirrored client-side) ---------- */

export const LIMITS = {
  maxTags: 6,
  messageLength: 500,
  noteLength: 500,
  appealLength: 2000,
  reportSnapshotMessages: 40,
  gracePeriodMs: 45_000, // reconnect grace window
  queueTtlMs: 90_000, // waiting entries expire after this
  widenAfterMs: 6_000, // shared-tag window before broadening the search
} as const;

/* ---------- Queue / matching ---------- */

export interface JoinPreferences {
  tags: InterestTag[];
  region: Region;
  language: Language;
}

export interface PartnerInfo {
  /** Opaque anonymous label; never a username or profile. */
  label: "Stranger" | "Scripted partner";
  sharedTags: InterestTag[];
  region: Region;
  language: Language;
}

export interface MatchInfo {
  roomId: string;
  reconnectToken: string;
  partner: PartnerInfo;
}

export type JoinStatus =
  | { status: "queued"; sessionId: string }
  | { status: "matched" } & MatchInfo
  | { status: "banned"; banId: string; until: number | null }
  | { status: "error"; error: string };

export type QueuePoll =
  | { status: "waiting"; waitedMs: number; widened: boolean }
  | ({ status: "matched" } & MatchInfo)
  | { status: "gone" }
  | { status: "banned"; banId: string };

/* ---------- Rooms / messages ---------- */

export interface ChatMessage {
  id: string;
  authorId: string;
  text: string;
  replyTo?: { id: string; excerpt: string };
  sentAt: number;
}

export interface RoomSnapshot {
  roomId: string;
  partner: PartnerInfo;
  messages: ChatMessage[];
  partnerOnline: boolean;
  graceUntil: number | null;
}

export type RoomCloseReason =
  | "partner-left"
  | "grace-expired"
  | "self-left"
  | "reported";

export type RoomEvent =
  | { type: "snapshot"; snapshot: RoomSnapshot }
  | { type: "message"; message: ChatMessage }
  | { type: "typing"; fromPartner: boolean; until: number }
  | { type: "presence"; partnerOnline: boolean }
  | { type: "grace"; graceUntil: number | null }
  | {
      type: "closed";
      reason: RoomCloseReason;
      reportRef?: string;
    };

/** Client-side transport contract. The UI only ever sees this interface. */
export interface RealtimeClient {
  /** Opens the channel and resolves after the initial snapshot arrives. */
  connect(): Promise<RoomSnapshot>;
  onEvent(handler: (event: RoomEvent) => void): () => void;
  sendMessage(
    text: string,
    replyTo?: { id: string; excerpt: string },
  ): Promise<ChatMessage>;
  /** Debounced by the caller; transport may drop redundant calls. */
  setTyping(isTyping: boolean): Promise<void>;
  /** Notifies the server we are leaving on purpose (no grace period). */
  leave(): Promise<void>;
  /** Tears down listeners. Safe to call more than once. */
  dispose(): void;
}

/* ---------- Moderation ---------- */

export const REPORT_REASONS = [
  "harassment",
  "sexual-content",
  "spam-scam",
  "violence",
  "self-harm-concern",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportRecord {
  id: string;
  reportRef: string;
  roomId: string;
  reason: ReportReason;
  note: string;
  messageCount: number;
  createdAt: number;
  status: "open" | "reviewed" | "dismissed";
}

export interface BanRecord {
  id: string;
  banId: string;
  reason: string;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface AppealRecord {
  id: string;
  banId: string;
  note: string;
  contact: string | null;
  createdAt: number;
  status: "received" | "upheld" | "lifted";
}
