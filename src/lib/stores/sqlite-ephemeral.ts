/**
 * Sandbox ephemeral store: a node:sqlite twin of the Cloudflare D1 schema.
 * The SQL is deliberately identical to the D1 migration in
 * docs/d1-schema.sql so behavior matches across environments.
 */

import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { getRuntime } from "../server/env";
import { LIMITS, type ChatMessage, type InterestTag, type Language, type Region } from "../types";
import type { EphemeralStore, QueueEntry, QueueStatus, RealtimeStore, RoomMeta } from "./interfaces";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS queue_entries (
  session_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'waiting',
  tags TEXT NOT NULL DEFAULT '[]',
  region TEXT NOT NULL,
  language TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  matched_room TEXT,
  identity_hash TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_queue_status ON queue_entries(status, joined_at);

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'live',
  shared_tags TEXT NOT NULL DEFAULT '[]',
  region TEXT NOT NULL,
  language TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  grace_until INTEGER,
  closed_at INTEGER,
  closed_reason TEXT
);

CREATE TABLE IF NOT EXISTS room_participants (
  room_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  token TEXT NOT NULL,
  online INTEGER NOT NULL DEFAULT 0,
  left_at INTEGER,
  PRIMARY KEY (room_id, session_id)
);

CREATE TABLE IF NOT EXISTS rate_windows (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE IF NOT EXISTS live_messages (
  room_id TEXT NOT NULL,
  msg_id TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  reply_id TEXT,
  reply_excerpt TEXT,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, msg_id)
);

CREATE TABLE IF NOT EXISTS typing_state (
  room_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  until INTEGER NOT NULL,
  PRIMARY KEY (room_id, session_id)
);
`;

interface CachedDb {
  db: DatabaseSync;
  path: string;
}

const CACHE = globalThis as unknown as { __scSqlite?: CachedDb };

function openDb(): DatabaseSync {
  const { dbDir } = getRuntime();
  const file = path.join(dbDir, "state.db");
  if (CACHE.__scSqlite && CACHE.__scSqlite.path === file) return CACHE.__scSqlite.db;
  mkdirSync(dbDir, { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 2500;");
  db.exec(SCHEMA);
  CACHE.__scSqlite = { db, path: file };
  return db;
}

interface QueueRow {
  session_id: string;
  status: string;
  tags: string;
  region: string;
  language: string;
  joined_at: number;
  matched_room: string | null;
  identity_hash: string;
  last_seen: number;
}

function rowToEntry(row: QueueRow): QueueEntry {
  return {
    sessionId: row.session_id,
    status: row.status as QueueStatus,
    tags: JSON.parse(row.tags) as InterestTag[],
    region: row.region as Region,
    language: row.language as Language,
    joinedAt: row.joined_at,
    matchedRoom: row.matched_room,
    identityHash: row.identity_hash,
    lastSeen: row.last_seen,
  };
}

export class SqliteEphemeralStore implements EphemeralStore {
  private db: DatabaseSync;

  constructor() {
    this.db = openDb();
  }

  async insertWaiting(entry: QueueEntry): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO queue_entries
           (session_id, status, tags, region, language, joined_at, matched_room, identity_hash, last_seen)
         VALUES (?, 'waiting', ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           status = 'waiting',
           tags = excluded.tags,
           region = excluded.region,
           language = excluded.language,
           joined_at = excluded.joined_at,
           matched_room = NULL,
           last_seen = excluded.last_seen`,
      )
      .run(
        entry.sessionId,
        JSON.stringify(entry.tags),
        entry.region,
        entry.language,
        entry.joinedAt,
        entry.identityHash,
        entry.lastSeen,
      );
  }

  /** Upserts the row with status='matched' — used by the winning claimer. */
  async markSelfMatched(entry: QueueEntry): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO queue_entries
           (session_id, status, tags, region, language, joined_at, matched_room, identity_hash, last_seen)
         VALUES (?, 'matched', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           status = 'matched',
           matched_room = excluded.matched_room,
           last_seen = excluded.last_seen`,
      )
      .run(
        entry.sessionId,
        JSON.stringify(entry.tags),
        entry.region,
        entry.language,
        entry.joinedAt,
        entry.matchedRoom,
        entry.identityHash,
        entry.lastSeen,
      );
  }

  async findCandidate(
    prefs: { tags: InterestTag[]; region: Region; language: Language },
    excludeSessionId: string,
    mode: "strict" | "broad",
    now: number,
  ): Promise<QueueEntry | null> {
    // Compatibility: "any"/"worldwide" are wildcards, otherwise exact match.
    const liveness = `last_seen > ?`;
    const langCompat = `(language = 'any' OR ? = 'any' OR language = ?)`;
    const regionCompat = `(region = 'worldwide' OR ? = 'worldwide' OR region = ?)`;
    const base = `SELECT * FROM queue_entries WHERE status = 'waiting' AND session_id != ? AND ${liveness} AND ${langCompat} AND ${regionCompat}`;
    const params: Array<string | number> = [
      now - 30_000,
      prefs.language,
      prefs.language,
      prefs.region,
      prefs.region,
    ];

    if (mode === "strict") {
      if (prefs.tags.length === 0) return null; // nothing strict to match on
      const placeholders = prefs.tags.map(() => "?").join(",");
      const tagOverlap = `EXISTS (SELECT 1 FROM json_each(queue_entries.tags) AS je WHERE je.value IN (${placeholders}))`;
      const row = this.db
        .prepare(`${base} AND ${tagOverlap} ORDER BY joined_at ASC LIMIT 1`)
        .get(excludeSessionId, ...params, ...prefs.tags) as QueueRow | undefined;
      return row ? rowToEntry(row) : null;
    }

    // Broad pass: tagless entries are always claimable; tagged entries only
    // after they have waited past the widen window.
    const broad = `AND (json_array_length(tags) = 0 OR joined_at <= ?)`;
    const row = this.db
      .prepare(`${base} ${broad} ORDER BY joined_at ASC LIMIT 1`)
      .get(excludeSessionId, ...params, now - LIMITS.widenAfterMs) as QueueRow | undefined;
    return row ? rowToEntry(row) : null;
  }

  async claimForMatch(sessionId: string, roomId: string): Promise<boolean> {
    // Atomic claim: the conditional WHERE makes exactly one caller win.
    const result = this.db
      .prepare(
        `UPDATE queue_entries SET status = 'matched', matched_room = ? WHERE session_id = ? AND status = 'waiting'`,
      )
      .run(roomId, sessionId);
    return Number(result.changes) === 1;
  }

  async getQueueEntry(sessionId: string): Promise<QueueEntry | null> {
    const row = this.db
      .prepare(`SELECT * FROM queue_entries WHERE session_id = ?`)
      .get(sessionId) as QueueRow | undefined;
    return row ? rowToEntry(row) : null;
  }

  async touchQueueEntry(sessionId: string, now: number): Promise<void> {
    this.db
      .prepare(`UPDATE queue_entries SET last_seen = ? WHERE session_id = ?`)
      .run(now, sessionId);
  }

  async deleteQueueEntry(sessionId: string): Promise<void> {
    this.db.prepare(`DELETE FROM queue_entries WHERE session_id = ?`).run(sessionId);
  }

  async sweepStale(now: number): Promise<number> {
    // Waiting entries go after 30s without a poll; matched entries serve
    // only the seconds-long handoff to the room, so 30 minutes is ample.
    const gone = this.db
      .prepare(
        `DELETE FROM queue_entries WHERE (status = 'waiting' AND last_seen < ?) OR (status != 'waiting' AND joined_at < ?)`,
      )
      .run(now - 30_000, now - 1_800_000).changes;
    this.db.prepare(`DELETE FROM rate_windows WHERE window_start < ?`).run(now - 3600_000);
    return Number(gone);
  }

  async createRoom(room: RoomMeta): Promise<void> {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO rooms (room_id, state, shared_tags, region, language, created_at, grace_until, closed_at, closed_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          room.roomId,
          room.state,
          JSON.stringify(room.sharedTags),
          room.region,
          room.language,
          room.createdAt,
          room.graceUntil,
          room.closedAt,
          room.closedReason,
        );
      for (const participant of room.participants) {
        this.db
          .prepare(
            `INSERT INTO room_participants (room_id, session_id, role, token, online, left_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(room.roomId, participant.sessionId, participant.role, participant.token, participant.online ? 1 : 0, participant.leftAt);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async getRoom(roomId: string): Promise<RoomMeta | null> {
    const roomRow = this.db.prepare(`SELECT * FROM rooms WHERE room_id = ?`).get(roomId) as
      | {
          room_id: string;
          state: string;
          shared_tags: string;
          region: string;
          language: string;
          created_at: number;
          grace_until: number | null;
          closed_at: number | null;
          closed_reason: string | null;
        }
      | undefined;
    if (!roomRow) return null;
    const participantRows = this.db
      .prepare(`SELECT * FROM room_participants WHERE room_id = ? ORDER BY role ASC`)
      .all(roomId) as Array<{
      session_id: string;
      role: string;
      token: string;
      online: number;
      left_at: number | null;
    }>;
    return {
      roomId: roomRow.room_id,
      state: roomRow.state as RoomMeta["state"],
      createdAt: roomRow.created_at,
      graceUntil: roomRow.grace_until,
      closedAt: roomRow.closed_at,
      closedReason: roomRow.closed_reason,
      sharedTags: JSON.parse(roomRow.shared_tags) as InterestTag[],
      region: roomRow.region as Region,
      language: roomRow.language as Language,
      participants: participantRows.map((p) => ({
        sessionId: p.session_id,
        role: p.role as "a" | "b",
        token: p.token,
        online: p.online === 1,
        leftAt: p.left_at,
      })),
    };
  }

  async setRoomState(roomId: string, state: RoomMeta["state"], graceUntil: number | null): Promise<void> {
    this.db
      .prepare(`UPDATE rooms SET state = ?, grace_until = ? WHERE room_id = ?`)
      .run(state, graceUntil, roomId);
  }

  async setParticipantOnline(roomId: string, sessionId: string, online: boolean): Promise<void> {
    this.db
      .prepare(`UPDATE room_participants SET online = ? WHERE room_id = ? AND session_id = ?`)
      .run(online ? 1 : 0, roomId, sessionId);
  }

  async markParticipantLeft(roomId: string, sessionId: string, reason: string, now: number): Promise<void> {
    this.db
      .prepare(`UPDATE room_participants SET left_at = ?, online = 0 WHERE room_id = ? AND session_id = ?`)
      .run(now, roomId, sessionId);
    this.db
      .prepare(`UPDATE rooms SET closed_at = COALESCE(closed_at, ?), closed_reason = ? WHERE room_id = ?`)
      .run(now, reason, roomId);
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.db.prepare(`DELETE FROM rooms WHERE room_id = ?`).run(roomId);
    this.db.prepare(`DELETE FROM room_participants WHERE room_id = ?`).run(roomId);
  }

  async hitRateLimit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean> {
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const row = this.db
      .prepare(
        `INSERT INTO rate_windows (bucket, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .get(bucket, windowStart) as { count: number } | undefined;
    return !(row && row.count > limit);
  }
}

/** Live-message persistence lives in the same SQLite file. Rooms are purged on close. */
export class SqliteRealtimeStore implements RealtimeStore {
  private db: DatabaseSync;

  constructor() {
    this.db = openDb();
  }

  async createRoom(roomId: string, _sessionIdA: string, _sessionIdB: string): Promise<void> {
    // Rooms are implicit in live_messages / typing_state; nothing to create.
    void roomId;
  }

  async appendMessage(roomId: string, message: ChatMessage): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO live_messages (room_id, msg_id, author, text, reply_id, reply_excerpt, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        roomId,
        message.id,
        message.authorId,
        message.text,
        message.replyTo?.id ?? null,
        message.replyTo?.excerpt ?? null,
        message.sentAt,
      );
  }

  async recentMessages(roomId: string, limit: number): Promise<ChatMessage[]> {
    const rows = this.db
      .prepare(`SELECT * FROM live_messages WHERE room_id = ? ORDER BY sent_at ASC, msg_id ASC`)
      .all(roomId) as Array<{
      msg_id: string;
      author: string;
      text: string;
      reply_id: string | null;
      reply_excerpt: string | null;
      sent_at: number;
    }>;
    const clipped = rows.slice(Math.max(0, rows.length - limit));
    return clipped.map((row) => ({
      id: row.msg_id,
      authorId: row.author,
      text: row.text,
      replyTo: row.reply_id ? { id: row.reply_id, excerpt: row.reply_excerpt ?? "" } : undefined,
      sentAt: row.sent_at,
    }));
  }

  async setTyping(roomId: string, sessionId: string, until: number): Promise<void> {
    this.db
      .prepare(`INSERT OR REPLACE INTO typing_state (room_id, session_id, until) VALUES (?, ?, ?)`)
      .run(roomId, sessionId, until);
  }

  async clearTyping(roomId: string, sessionId: string): Promise<void> {
    this.db
      .prepare(`DELETE FROM typing_state WHERE room_id = ? AND session_id = ?`)
      .run(roomId, sessionId);
  }

  async readTyping(roomId: string, excludeSessionId: string, now: number): Promise<number | null> {
    const row = this.db
      .prepare(`SELECT until FROM typing_state WHERE room_id = ? AND session_id != ?`)
      .get(roomId, excludeSessionId) as { until: number } | undefined;
    return row && row.until > now ? row.until : null;
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.db.prepare(`DELETE FROM live_messages WHERE room_id = ?`).run(roomId);
    this.db.prepare(`DELETE FROM typing_state WHERE room_id = ?`).run(roomId);
  }

  async setPresence(): Promise<void> {
    // The in-memory bus carries presence in the sandbox; no row needed.
  }

  async setRoomFlags(): Promise<void> {
    // Same: room flags live in the ephemeral rooms table already.
  }
}
