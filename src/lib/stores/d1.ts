/**
 * Production ephemeral store on Cloudflare D1. The SQL mirrors
 * docs/d1-schema.sql and the sandbox twin exactly, including the conditional
 * claim update that guarantees single-winner matchmaking.
 *
 * The binding is injected by the Workers deployment glue
 * (see docs/DEPLOYMENT.md): on Cloudflare, `globalThis.__SC_D1` is assigned
 * from `getCloudflareContext().env.DB`; locally the sandbox twin is used.
 */

import "server-only";
import { LIMITS, type InterestTag, type Language, type Region } from "../types";
import type { EphemeralStore, QueueEntry, QueueStatus, RoomMeta } from "./interfaces";

export interface D1Statement {
  bind(...params: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes?: number } }>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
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

export class D1EphemeralStore implements EphemeralStore {
  private db: D1Like;

  private constructor(db: D1Like) {
    this.db = db;
  }

  static from(db: D1Like): D1EphemeralStore {
    return new D1EphemeralStore(db);
  }

  private toRow(entry: QueueEntry): unknown[] {
    return [
      entry.sessionId,
      JSON.stringify(entry.tags),
      entry.region,
      entry.language,
      entry.joinedAt,
      entry.identityHash,
      entry.lastSeen,
    ];
  }

  async insertWaiting(entry: QueueEntry): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO queue_entries
           (session_id, status, tags, region, language, joined_at, matched_room, identity_hash, last_seen)
         VALUES (?1, 'waiting', ?2, ?3, ?4, ?5, NULL, ?6, ?7)
         ON CONFLICT(session_id) DO UPDATE SET
           status = 'waiting', tags = ?2, region = ?3, language = ?4,
           joined_at = ?5, matched_room = NULL, last_seen = ?7`,
      )
      .bind(...this.toRow(entry))
      .run();
  }

  async markSelfMatched(entry: QueueEntry): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO queue_entries
           (session_id, status, tags, region, language, joined_at, matched_room, identity_hash, last_seen)
         VALUES (?1, 'matched', ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(session_id) DO UPDATE SET
           status = 'matched', matched_room = ?6, last_seen = ?8`,
      )
      .bind(entry.sessionId, JSON.stringify(entry.tags), entry.region, entry.language, entry.joinedAt, entry.matchedRoom, entry.identityHash, entry.lastSeen)
      .run();
  }

  async findCandidate(
    prefs: { tags: InterestTag[]; region: Region; language: Language },
    excludeSessionId: string,
    mode: "strict" | "broad",
    now: number,
  ): Promise<QueueEntry | null> {
    const liveness = `last_seen > ?1`;
    const langCompat = `(language = 'any' OR ?2 = 'any' OR language = ?3)`;
    const regionCompat = `(region = 'worldwide' OR ?4 = 'worldwide' OR region = ?5)`;
    const base = `SELECT * FROM queue_entries WHERE status = 'waiting' AND session_id != ?6 AND ${liveness} AND ${langCompat} AND ${regionCompat}`;
    const params = [now - 30_000, prefs.language, prefs.language, prefs.region, prefs.region, excludeSessionId];

    if (mode === "strict") {
      if (prefs.tags.length === 0) return null;
      const placeholders = prefs.tags.map((_, index) => `?${7 + index}`).join(",");
      const tagOverlap = `EXISTS (SELECT 1 FROM json_each(queue_entries.tags) AS je WHERE je.value IN (${placeholders}))`;
      const row = await this.db
        .prepare(`${base} AND ${tagOverlap} ORDER BY joined_at ASC LIMIT 1`)
        .bind(...params, ...prefs.tags)
        .first<QueueRow>();
      return row ? rowToEntry(row) : null;
    }

    const broad = `AND (json_array_length(tags) = 0 OR joined_at <= ?7)`;
    const row = await this.db
      .prepare(`${base} ${broad} ORDER BY joined_at ASC LIMIT 1`)
      .bind(...params, now - LIMITS.widenAfterMs)
      .first<QueueRow>();
    return row ? rowToEntry(row) : null;
  }

  async claimForMatch(sessionId: string, roomId: string): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE queue_entries SET status = 'matched', matched_room = ?1 WHERE session_id = ?2 AND status = 'waiting'`,
      )
      .bind(roomId, sessionId)
      .run();
    return (result.meta.changes ?? 0) === 1;
  }

  async getQueueEntry(sessionId: string): Promise<QueueEntry | null> {
    const row = await this.db.prepare(`SELECT * FROM queue_entries WHERE session_id = ?1`).bind(sessionId).first<QueueRow>();
    return row ? rowToEntry(row) : null;
  }

  async touchQueueEntry(sessionId: string, now: number): Promise<void> {
    await this.db.prepare(`UPDATE queue_entries SET last_seen = ?1 WHERE session_id = ?2`).bind(now, sessionId).run();
  }

  async deleteQueueEntry(sessionId: string): Promise<void> {
    await this.db.prepare(`DELETE FROM queue_entries WHERE session_id = ?1`).bind(sessionId).run();
  }

  async sweepStale(now: number): Promise<number> {
    // Waiting entries go after 30s without a poll; matched entries serve
    // only the seconds-long handoff to the room, so 30 minutes is ample.
    const gone = await this.db
      .prepare(`DELETE FROM queue_entries WHERE (status = 'waiting' AND last_seen < ?1) OR (status != 'waiting' AND joined_at < ?2)`)
      .bind(now - 30_000, now - 1_800_000)
      .run();
    await this.db.prepare(`DELETE FROM rate_windows WHERE window_start < ?1`).bind(now - 3600_000).run();
    return gone.meta.changes ?? 0;
  }

  async createRoom(room: RoomMeta): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO rooms (room_id, state, shared_tags, region, language, created_at, grace_until, closed_at, closed_reason)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .bind(
        room.roomId,
        room.state,
        JSON.stringify(room.sharedTags),
        room.region,
        room.language,
        room.createdAt,
        room.graceUntil,
        room.closedAt,
        room.closedReason,
      )
      .run();
    for (const participant of room.participants) {
      await this.db
        .prepare(
          `INSERT INTO room_participants (room_id, session_id, role, token, online, left_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
        )
        .bind(room.roomId, participant.sessionId, participant.role, participant.token, participant.online ? 1 : 0, participant.leftAt)
        .run();
    }
  }

  async getRoom(roomId: string): Promise<RoomMeta | null> {
    const roomRow = await this.db.prepare(`SELECT * FROM rooms WHERE room_id = ?1`).bind(roomId).first<{
      room_id: string;
      state: string;
      shared_tags: string;
      region: string;
      language: string;
      created_at: number;
      grace_until: number | null;
      closed_at: number | null;
      closed_reason: string | null;
    }>();
    if (!roomRow) return null;
    const participants = await this.db
      .prepare(`SELECT * FROM room_participants WHERE room_id = ?1 ORDER BY role ASC`)
      .bind(roomId)
      .all<{
        session_id: string;
        role: string;
        token: string;
        online: number;
        left_at: number | null;
      }>();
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
      participants: participants.results.map((p) => ({
        sessionId: p.session_id,
        role: p.role as "a" | "b",
        token: p.token,
        online: p.online === 1,
        leftAt: p.left_at,
      })),
    };
  }

  async setRoomState(roomId: string, state: RoomMeta["state"], graceUntil: number | null): Promise<void> {
    await this.db.prepare(`UPDATE rooms SET state = ?1, grace_until = ?2 WHERE room_id = ?3`).bind(state, graceUntil, roomId).run();
  }

  async setParticipantOnline(roomId: string, sessionId: string, online: boolean): Promise<void> {
    await this.db
      .prepare(`UPDATE room_participants SET online = ?1 WHERE room_id = ?2 AND session_id = ?3`)
      .bind(online ? 1 : 0, roomId, sessionId)
      .run();
  }

  async markParticipantLeft(roomId: string, sessionId: string, reason: string, now: number): Promise<void> {
    await this.db
      .prepare(`UPDATE room_participants SET left_at = ?1, online = 0 WHERE room_id = ?2 AND session_id = ?3`)
      .bind(now, roomId, sessionId)
      .run();
    await this.db
      .prepare(`UPDATE rooms SET closed_at = COALESCE(closed_at, ?1), closed_reason = ?2 WHERE room_id = ?3`)
      .bind(now, reason, roomId)
      .run();
  }

  async deleteRoom(roomId: string): Promise<void> {
    await this.db.prepare(`DELETE FROM rooms WHERE room_id = ?1`).bind(roomId).run();
    await this.db.prepare(`DELETE FROM room_participants WHERE room_id = ?1`).bind(roomId).run();
  }

  async hitRateLimit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean> {
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const row = await this.db
      .prepare(
        `INSERT INTO rate_windows (bucket, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .bind(bucket, windowStart)
      .first<{ count: number }>();
    return !(row && row.count > limit);
  }
}
