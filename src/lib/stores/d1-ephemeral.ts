/**
 * D1 ephemeral store — matchmaking queue, rooms, participants, rate limits.
 *
 * Replaces SqliteEphemeralStore entirely. No node:sqlite, no fs, no path.
 * Every write that must be atomic goes through D1 `batch()`.
 */

export interface QueueEntry {
  id: string;
  sessionHash: string;
  userId: string | null;
  preferences: Record<string, unknown>;
  status: "waiting" | "matched" | "expired";
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export interface Room {
  id: string;
  status: "live" | "closed";
  createdAt: number;
  closedAt: number | null;
  meta: Record<string, unknown>;
}

export interface Participant {
  roomId: string;
  sessionHash: string;
  userId: string | null;
  role: "initiator" | "partner";
  joinedAt: number;
  leftAt: number | null;
}

export interface RateResult {
  allowed: boolean;
  count: number;
  limit: number;
  resetAt: number;
}

const QUEUE_TTL_MS = 30_000;

function toEntry(row: any): QueueEntry {
  return {
    id: row.id,
    sessionHash: row.session_hash,
    userId: row.user_id ?? null,
    preferences: safeParse(row.preferences_json),
    status: row.status,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
  };
}

function toRoom(row: any): Room {
  return {
    id: row.id,
    status: row.status,
    createdAt: Number(row.created_at),
    closedAt: row.closed_at === null ? null : Number(row.closed_at),
    meta: safeParse(row.meta_json),
  };
}

function safeParse(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export class D1EphemeralStore {
  constructor(private db: D1Database) {}

  /* --------------------------- queue ---------------------------- */

  async enqueue(entry: {
    sessionHash: string;
    userId?: string | null;
    preferences: Record<string, unknown>;
    now: number;
  }): Promise<QueueEntry> {
    const id = crypto.randomUUID();
    const expiresAt = entry.now + QUEUE_TTL_MS;

    await this.db
      .prepare(
        `INSERT INTO queue_entries
           (id, session_hash, user_id, preferences_json, status, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        id,
        entry.sessionHash,
        entry.userId ?? null,
        JSON.stringify(entry.preferences),
        entry.now,
        entry.now,
        expiresAt,
      )
      .run();

    // One live queue row per session: retire any previous waiting row.
    await this.db
      .prepare(
        `UPDATE queue_entries
            SET status = 'expired', updated_at = ?
          WHERE session_hash = ? AND id != ? AND status = 'waiting'`,
      )
      .bind(entry.now, entry.sessionHash, id)
      .run();

    return {
      id,
      sessionHash: entry.sessionHash,
      userId: entry.userId ?? null,
      preferences: entry.preferences,
      status: "waiting",
      createdAt: entry.now,
      updatedAt: entry.now,
      expiresAt,
    };
  }

  async findCandidate(
    sessionHash: string,
    now: number,
  ): Promise<QueueEntry | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM queue_entries
          WHERE status = 'waiting'
            AND session_hash != ?
            AND (expires_at IS NULL OR expires_at > ?)
          ORDER BY created_at ASC
          LIMIT 1`,
      )
      .bind(sessionHash, now)
      .first();
    return row ? toEntry(row) : null;
  }

  async removeFromQueue(sessionHash: string, now: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE queue_entries SET status = 'expired', updated_at = ?
          WHERE session_hash = ? AND status = 'waiting'`,
      )
      .bind(now, sessionHash)
      .run();
  }

  async pruneExpired(now: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE queue_entries SET status = 'expired', updated_at = ?
          WHERE status = 'waiting' AND expires_at IS NOT NULL AND expires_at <= ?`,
      )
      .bind(now, now)
      .run();
  }

  /* --------------------------- rooms ---------------------------- */

  /**
   * Atomically pair two sessions: create the room, add both participants,
   * and mark both queue rows matched. Single batch = single transaction.
   */
  async pair(
    self: QueueEntry,
    candidate: QueueEntry,
    now: number,
  ): Promise<Room> {
    const roomId = crypto.randomUUID();
    const meta = {
      initiatorSession: candidate.sessionHash,
      partnerSession: self.sessionHash,
      preferences: self.preferences,
    };

    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO rooms (id, status, created_at, closed_at, meta_json)
           VALUES (?, 'live', ?, NULL, ?)`,
        )
        .bind(roomId, now, JSON.stringify(meta)),
      this.db
        .prepare(
          `INSERT INTO room_participants (room_id, session_hash, user_id, role, joined_at, left_at)
           VALUES (?, ?, ?, 'initiator', ?, NULL)`,
        )
        .bind(roomId, candidate.sessionHash, candidate.userId, now),
      this.db
        .prepare(
          `INSERT INTO room_participants (room_id, session_hash, user_id, role, joined_at, left_at)
           VALUES (?, ?, ?, 'partner', ?, NULL)`,
        )
        .bind(roomId, self.sessionHash, self.userId, now),
      this.db
        .prepare(
          `UPDATE queue_entries SET status = 'matched', updated_at = ? WHERE id = ?`,
        )
        .bind(now, candidate.id),
      this.db
        .prepare(
          `UPDATE queue_entries SET status = 'matched', updated_at = ? WHERE id = ?`,
        )
        .bind(now, self.id),
    ]);

    return { id: roomId, status: "live", createdAt: now, closedAt: null, meta };
  }

  async getRoom(roomId: string): Promise<Room | null> {
    const row = await this.db
      .prepare("SELECT * FROM rooms WHERE id = ? LIMIT 1")
      .bind(roomId)
      .first();
    return row ? toRoom(row) : null;
  }

  async getParticipants(roomId: string): Promise<Participant[]> {
    const res = await this.db
      .prepare(
        "SELECT * FROM room_participants WHERE room_id = ? ORDER BY joined_at ASC",
      )
      .bind(roomId)
      .all();
    return (res.results ?? []).map((r: any) => ({
      roomId: r.room_id,
      sessionHash: r.session_hash,
      userId: r.user_id ?? null,
      role: r.role,
      joinedAt: Number(r.joined_at),
      leftAt: r.left_at === null ? null : Number(r.left_at),
    }));
  }

  async closeRoom(roomId: string, now: number): Promise<void> {
    await this.db
      .prepare("UPDATE rooms SET status = 'closed', closed_at = ? WHERE id = ?")
      .bind(now, roomId)
      .run();
  }

  /* ------------------------ rate limiting ----------------------- */

  /**
   * Fixed-window counter. Returns whether the caller is still under the
   * limit and how many requests remain in this window.
   */
  async hitRateLimit(
    bucketKey: string,
    windowStart: number,
    limit: number,
    windowMs: number,
    now: number,
  ): Promise<RateResult> {
    const row = await this.db
      .prepare(
        `INSERT INTO rate_windows (bucket_key, window_start, count, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(bucket_key, window_start)
         DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
         RETURNING count`,
      )
      .bind(bucketKey, windowStart, now)
      .first();

    const count = Number((row as any)?.count ?? 1);
    return {
      allowed: count <= limit,
      count,
      limit,
      resetAt: windowStart + windowMs,
    };
  }

  async pruneRateWindows(before: number): Promise<void> {
    await this.db
      .prepare("DELETE FROM rate_windows WHERE window_start < ?")
      .bind(before)
      .run();
  }
}
