/**
 * D1 durable store — drop-in replacement for the Neon durable store.
 *
 * Implements the exact same interface as `neon.ts` / `sqlite-durable.ts`:
 *   init, q, insertReport, listReports, getReport, getReportMessages,
 *   setReportStatus, insertBan, findActiveBan, getBanByBanId, listBans,
 *   revokeBan, insertAppeal, listAppeals, setAppealStatus
 *
 * Differences from the Neon version:
 *   - placeholders are `?` instead of `$1..$n`
 *   - `.run()` / `.all()` / `.first()` instead of a query promise
 *   - writes are batched where atomicity matters
 */

export type ReportStatus = "open" | "reviewed" | "closed";

export interface ReportMessageInput {
  authorHash: string;
  text: string;
  sentAt: number;
}

export interface ReportInput {
  reportRef: string;
  roomId: string;
  reason: string;
  note: string;
  reporterHash: string;
  partnerHash: string;
  messages: ReportMessageInput[];
}

export interface Report {
  id: string;
  reportRef: string;
  roomId: string;
  reason: string;
  note: string;
  messageCount: number;
  createdAt: number;
  status: string;
}

export interface ReportDetail extends Report {
  reporterHash: string;
  partnerHash: string;
}

export interface ReportMessage {
  authorHash: string;
  text: string;
  sentAt: number;
}

export interface Ban {
  id: string;
  banId: string;
  reason: string;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface Appeal {
  id: string;
  banId: string;
  note: string;
  contact: string | null;
  createdAt: number;
  status: string;
}

/* ------------------------------------------------------------------ */
/* Schema — identical to the Postgres DDL, valid SQLite as-is          */
/* ------------------------------------------------------------------ */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS report_snapshots (
     id TEXT PRIMARY KEY,
     report_ref TEXT NOT NULL UNIQUE,
     room_id TEXT NOT NULL,
     reason TEXT NOT NULL,
     note TEXT NOT NULL DEFAULT '',
     reporter_hash TEXT NOT NULL,
     partner_hash TEXT NOT NULL,
     message_count INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'open'
   )`,
  `CREATE TABLE IF NOT EXISTS report_messages (
     report_id TEXT NOT NULL,
     seq INTEGER NOT NULL,
     author_hash TEXT NOT NULL,
     text TEXT NOT NULL,
     sent_at INTEGER NOT NULL,
     PRIMARY KEY (report_id, seq)
   )`,
  `CREATE TABLE IF NOT EXISTS bans (
     id TEXT PRIMARY KEY,
     ban_id TEXT NOT NULL UNIQUE,
     identifier_hash TEXT NOT NULL,
     reason TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER,
     revoked_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS idx_bans_identifier ON bans(identifier_hash)`,
  `CREATE TABLE IF NOT EXISTS appeals (
     id TEXT PRIMARY KEY,
     ban_id TEXT NOT NULL,
     note TEXT NOT NULL,
     contact TEXT,
     ip_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'received'
   )`,
];

/* ------------------------------------------------------------------ */
/* Row mappers — mirror s(), t(), u() in the bundled Neon store        */
/* ------------------------------------------------------------------ */

function toReport(row: any): Report {
  return {
    id: row.id,
    reportRef: row.report_ref,
    roomId: row.room_id,
    reason: row.reason,
    note: row.note,
    messageCount: Number(row.message_count),
    createdAt: Number(row.created_at),
    status: row.status,
  };
}

function toBan(row: any): Ban {
  return {
    id: row.id,
    banId: row.ban_id,
    reason: row.reason,
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at ?? null,
    revokedAt: row.revoked_at ?? null,
  };
}

function toAppeal(row: any): Appeal {
  return {
    id: row.id,
    banId: row.ban_id,
    note: row.note,
    contact: row.contact ?? null,
    createdAt: Number(row.created_at),
    status: row.status,
  };
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

export class D1DurableStore {
  private db: D1Database;
  private ready: Promise<void>;

  constructor(db: D1Database) {
    this.db = db;
    this.ready = this.init();
  }

  async init(): Promise<void> {
    // D1 has no multi-statement exec on the prepared API; run each DDL
    // statement through batch(), which is atomic and cheap.
    await this.db.batch(SCHEMA.map((sql) => this.db.prepare(sql)));
  }

  /** Generic query helper kept for parity with the Neon store's `q()`. */
  async q(sql: string, params: unknown[] = []): Promise<any[]> {
    await this.ready;
    const stmt = this.db.prepare(sql);
    const bound = params.length ? stmt.bind(...params) : stmt;
    const res = await bound.all();
    return res.results ?? [];
  }

  /* ---------------------------- reports --------------------------- */

  async insertReport(input: ReportInput): Promise<Report> {
    await this.ready;
    const id = crypto.randomUUID();
    const createdAt = Date.now();

    const stmts = [
      this.db
        .prepare(
          `INSERT INTO report_snapshots
             (id, report_ref, room_id, reason, note, reporter_hash, partner_hash, message_count, created_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
        )
        .bind(
          id,
          input.reportRef,
          input.roomId,
          input.reason,
          input.note,
          input.reporterHash,
          input.partnerHash,
          input.messages.length,
          createdAt,
        ),
      ...input.messages.map((m, seq) =>
        this.db
          .prepare(
            `INSERT INTO report_messages (report_id, seq, author_hash, text, sent_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(id, seq, m.authorHash, m.text, m.sentAt),
      ),
    ];

    await this.db.batch(stmts);

    return {
      id,
      reportRef: input.reportRef,
      roomId: input.roomId,
      reason: input.reason,
      note: input.note,
      messageCount: input.messages.length,
      createdAt,
      status: "open",
    };
  }

  async listReports(): Promise<Report[]> {
    const rows = await this.q(
      "SELECT * FROM report_snapshots ORDER BY created_at DESC LIMIT 200",
    );
    return rows.map(toReport);
  }

  async getReport(id: string): Promise<ReportDetail | null> {
    const rows = await this.q(
      "SELECT * FROM report_snapshots WHERE id = ? LIMIT 1",
      [id],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      ...toReport(row),
      reporterHash: String(row.reporter_hash),
      partnerHash: String(row.partner_hash),
    };
  }

  async getReportMessages(reportId: string): Promise<ReportMessage[]> {
    const rows = await this.q(
      "SELECT author_hash, text, sent_at FROM report_messages WHERE report_id = ? ORDER BY seq ASC",
      [reportId],
    );
    return rows.map((r) => ({
      authorHash: String(r.author_hash),
      text: String(r.text),
      sentAt: Number(r.sent_at),
    }));
  }

  async setReportStatus(id: string, status: ReportStatus | string): Promise<void> {
    await this.ready;
    await this.db
      .prepare("UPDATE report_snapshots SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }

  /* ------------------------------ bans ---------------------------- */

  async insertBan(
    identifierHash: string,
    reason: string,
    banId: string,
    durationMs: number | null,
    now: number,
  ): Promise<Ban> {
    await this.ready;
    const id = crypto.randomUUID();
    const expiresAt = durationMs === null ? null : now + durationMs;

    await this.db
      .prepare(
        `INSERT INTO bans (id, ban_id, identifier_hash, reason, created_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(id, banId, identifierHash, reason, now, expiresAt)
      .run();

    return { id, banId, reason, createdAt: now, expiresAt, revokedAt: null };
  }

  async findActiveBan(
    identifierHashes: string[],
    now: number,
  ): Promise<Ban | null> {
    await this.ready;
    for (const hash of identifierHashes) {
      const row = await this.db
        .prepare(
          `SELECT * FROM bans
           WHERE identifier_hash = ? AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY created_at DESC LIMIT 1`,
        )
        .bind(hash, now)
        .first();
      if (row) return toBan(row);
    }
    return null;
  }

  async getBanByBanId(banId: string): Promise<Ban | null> {
    await this.ready;
    const row = await this.db
      .prepare("SELECT * FROM bans WHERE ban_id = ?")
      .bind(banId)
      .first();
    return row ? toBan(row) : null;
  }

  async listBans(): Promise<Ban[]> {
    const rows = await this.q(
      "SELECT * FROM bans ORDER BY created_at DESC LIMIT 200",
    );
    return rows.map(toBan);
  }

  async revokeBan(banId: string, now: number): Promise<void> {
    await this.ready;
    await this.db
      .prepare("UPDATE bans SET revoked_at = ? WHERE ban_id = ?")
      .bind(now, banId)
      .run();
  }

  /* ---------------------------- appeals --------------------------- */

  async insertAppeal(input: {
    banId: string;
    note: string;
    contact: string | null;
    ipHash: string;
  }): Promise<Appeal> {
    await this.ready;
    const id = crypto.randomUUID();
    const createdAt = Date.now();

    await this.db
      .prepare(
        `INSERT INTO appeals (id, ban_id, note, contact, ip_hash, created_at, status)
         VALUES (?, ?, ?, ?, ?, ?, 'received')`,
      )
      .bind(id, input.banId, input.note, input.contact, input.ipHash, createdAt)
      .run();

    return {
      id,
      banId: input.banId,
      note: input.note,
      contact: input.contact,
      createdAt,
      status: "received",
    };
  }

  async listAppeals(): Promise<Appeal[]> {
    const rows = await this.q(
      "SELECT * FROM appeals ORDER BY created_at DESC LIMIT 200",
    );
    return rows.map(toAppeal);
  }

  async setAppealStatus(id: string, status: string): Promise<void> {
    await this.ready;
    await this.db
      .prepare("UPDATE appeals SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }
}
