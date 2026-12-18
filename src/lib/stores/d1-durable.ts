/**
 * D1 durable store — moderation, reports, bans, appeals.
 *
 * Replaces the Neon Postgres store. Same method surface, D1 columns.
 */

export type ReportStatus = "open" | "reviewed" | "actioned" | "closed";
export type BanStatus = "active" | "revoked" | "expired";
export type AppealStatus = "received" | "reviewing" | "accepted" | "rejected";

export interface ReportInput {
  roomId: string;
  reporterHash: string;
  reportedHash: string;
  reason: string;
  payload: Record<string, unknown>;
  messages: { senderHash: string; body: string; createdAt: number }[];
}

export interface Report {
  id: string;
  roomId: string;
  reporterHash: string;
  reportedHash: string;
  reason: string;
  payload: Record<string, unknown>;
  status: string;
  createdAt: number;
}

export interface ReportMessage {
  id: string;
  reportId: string;
  senderHash: string;
  body: string;
  createdAt: number;
}

export interface Ban {
  id: string;
  banId: string;
  targetHash: string;
  userId: string | null;
  reason: string;
  status: string;
  expiresAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface Appeal {
  id: string;
  appealId: string;
  banId: string;
  appellantHash: string;
  reason: string;
  status: string;
  resolutionNote: string | null;
  createdAt: number;
  updatedAt: number;
}

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function toReport(row: any): Report {
  return {
    id: row.id,
    roomId: row.room_id,
    reporterHash: row.reporter_hash,
    reportedHash: row.reported_hash,
    reason: row.reason,
    payload: parseJson(row.payload_json),
    status: row.status,
    createdAt: Number(row.created_at),
  };
}

function toBan(row: any): Ban {
  return {
    id: row.id,
    banId: row.ban_id,
    targetHash: row.target_hash,
    userId: row.user_id ?? null,
    reason: row.reason,
    status: row.status,
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    createdAt: Number(row.created_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
  };
}

function toAppeal(row: any): Appeal {
  return {
    id: row.id,
    appealId: row.appeal_id,
    banId: row.ban_id,
    appellantHash: row.appellant_hash,
    reason: row.reason,
    status: row.status,
    resolutionNote: row.resolution_note ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class D1DurableStore {
  constructor(private db: D1Database) {}

  /* --------------------------- reports -------------------------- */

  async insertReport(input: ReportInput, now: number): Promise<Report> {
    const id = crypto.randomUUID();

    const statements = [
      this.db
        .prepare(
          `INSERT INTO report_snapshots
             (id, room_id, reporter_hash, reported_hash, reason, payload_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
        )
        .bind(
          id,
          input.roomId,
          input.reporterHash,
          input.reportedHash,
          input.reason,
          JSON.stringify(input.payload),
          now,
        ),
      ...input.messages.map((m) =>
        this.db
          .prepare(
            `INSERT INTO report_messages (id, report_id, sender_hash, body, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(crypto.randomUUID(), id, m.senderHash, m.body, m.createdAt),
      ),
    ];

    await this.db.batch(statements);

    return {
      id,
      roomId: input.roomId,
      reporterHash: input.reporterHash,
      reportedHash: input.reportedHash,
      reason: input.reason,
      payload: input.payload,
      status: "open",
      createdAt: now,
    };
  }

  async listReports(limit = 200): Promise<Report[]> {
    const res = await this.db
      .prepare(
        "SELECT * FROM report_snapshots ORDER BY created_at DESC LIMIT ?",
      )
      .bind(limit)
      .all();
    return (res.results ?? []).map(toReport);
  }

  async getReport(id: string): Promise<Report | null> {
    const row = await this.db
      .prepare("SELECT * FROM report_snapshots WHERE id = ? LIMIT 1")
      .bind(id)
      .first();
    return row ? toReport(row) : null;
  }

  async getReportMessages(reportId: string): Promise<ReportMessage[]> {
    const res = await this.db
      .prepare(
        "SELECT * FROM report_messages WHERE report_id = ? ORDER BY created_at ASC",
      )
      .bind(reportId)
      .all();
    return (res.results ?? []).map((r: any) => ({
      id: r.id,
      reportId: r.report_id,
      senderHash: r.sender_hash,
      body: r.body,
      createdAt: Number(r.created_at),
    }));
  }

  async setReportStatus(id: string, status: ReportStatus): Promise<void> {
    await this.db
      .prepare("UPDATE report_snapshots SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }

  /* ----------------------------- bans --------------------------- */

  async insertBan(input: {
    targetHash: string;
    userId?: string | null;
    reason: string;
    durationMs: number | null;
    now: number;
  }): Promise<Ban> {
    const id = crypto.randomUUID();
    const banId = crypto.randomUUID();
    const expiresAt =
      input.durationMs === null ? null : input.now + input.durationMs;

    await this.db
      .prepare(
        `INSERT INTO bans
           (id, ban_id, target_hash, user_id, reason, status, expires_at, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, NULL)`,
      )
      .bind(
        id,
        banId,
        input.targetHash,
        input.userId ?? null,
        input.reason,
        expiresAt,
        input.now,
      )
      .run();

    return {
      id,
      banId,
      targetHash: input.targetHash,
      userId: input.userId ?? null,
      reason: input.reason,
      status: "active",
      expiresAt,
      createdAt: input.now,
      revokedAt: null,
    };
  }

  /** Returns the newest live ban for any of the supplied hashes. */
  async findActiveBan(
    targetHashes: string[],
    now: number,
  ): Promise<Ban | null> {
    for (const hash of targetHashes) {
      if (!hash) continue;
      const row = await this.db
        .prepare(
          `SELECT * FROM bans
            WHERE target_hash = ?
              AND status = 'active'
              AND revoked_at IS NULL
              AND (expires_at IS NULL OR expires_at > ?)
            ORDER BY created_at DESC
            LIMIT 1`,
        )
        .bind(hash, now)
        .first();
      if (row) return toBan(row);
    }
    return null;
  }

  async getBanByBanId(banId: string): Promise<Ban | null> {
    const row = await this.db
      .prepare("SELECT * FROM bans WHERE ban_id = ? LIMIT 1")
      .bind(banId)
      .first();
    return row ? toBan(row) : null;
  }

  async listBans(limit = 200): Promise<Ban[]> {
    const res = await this.db
      .prepare("SELECT * FROM bans ORDER BY created_at DESC LIMIT ?")
      .bind(limit)
      .all();
    return (res.results ?? []).map(toBan);
  }

  async revokeBan(banId: string, now: number): Promise<void> {
    await this.db
      .prepare(
        "UPDATE bans SET status = 'revoked', revoked_at = ? WHERE ban_id = ?",
      )
      .bind(now, banId)
      .run();
  }

  /* --------------------------- appeals -------------------------- */

  async insertAppeal(input: {
    banId: string;
    appellantHash: string;
    reason: string;
    now: number;
  }): Promise<Appeal> {
    const id = crypto.randomUUID();
    const appealId = crypto.randomUUID();

    await this.db
      .prepare(
        `INSERT INTO appeals
           (id, appeal_id, ban_id, appellant_hash, reason, status, resolution_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'received', NULL, ?, ?)`,
      )
      .bind(
        id,
        appealId,
        input.banId,
        input.appellantHash,
        input.reason,
        input.now,
        input.now,
      )
      .run();

    return {
      id,
      appealId,
      banId: input.banId,
      appellantHash: input.appellantHash,
      reason: input.reason,
      status: "received",
      resolutionNote: null,
      createdAt: input.now,
      updatedAt: input.now,
    };
  }

  async listAppeals(limit = 200): Promise<Appeal[]> {
    const res = await this.db
      .prepare("SELECT * FROM appeals ORDER BY created_at DESC LIMIT ?")
      .bind(limit)
      .all();
    return (res.results ?? []).map(toAppeal);
  }

  async setAppealStatus(
    appealId: string,
    status: AppealStatus,
    resolutionNote: string | null,
    now: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE appeals
            SET status = ?, resolution_note = ?, updated_at = ?
          WHERE appeal_id = ?`,
      )
      .bind(status, resolutionNote, now, appealId)
      .run();
  }
}
