/**
 * Sandbox durable store: a node:sqlite twin of the Neon Postgres schema
 * (docs/neon-schema.sql). Only moderation, bans, and appeals land here, and
 * only ever as salted hashes and already-masked snapshots.
 */

import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { getRuntime } from "../server/env";
import type { AppealRecord, BanRecord, ReportRecord } from "../types";
import type { DurableStore, ReportInsert } from "./interfaces";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS report_snapshots (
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
);

CREATE TABLE IF NOT EXISTS report_messages (
  report_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  text TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (report_id, seq)
);

CREATE TABLE IF NOT EXISTS bans (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL UNIQUE,
  identifier_hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bans_identifier ON bans(identifier_hash);

CREATE TABLE IF NOT EXISTS appeals (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL,
  note TEXT NOT NULL,
  contact TEXT,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'received'
);
`;

const CACHE = globalThis as unknown as { __scDurable?: { db: DatabaseSync; path: string } };

function openDb(): DatabaseSync {
  const { dbDir } = getRuntime();
  const file = path.join(dbDir, "moderation.db");
  if (CACHE.__scDurable && CACHE.__scDurable.path === file) return CACHE.__scDurable.db;
  mkdirSync(dbDir, { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 2500;");
  db.exec(SCHEMA);
  CACHE.__scDurable = { db, path: file };
  return db;
}

function rowToReport(row: Record<string, unknown>): ReportRecord {
  return {
    id: row.id as string,
    reportRef: row.report_ref as string,
    roomId: row.room_id as string,
    reason: row.reason as ReportRecord["reason"],
    note: row.note as string,
    messageCount: row.message_count as number,
    createdAt: row.created_at as number,
    status: row.status as ReportRecord["status"],
  };
}

function rowToBan(row: Record<string, unknown>): BanRecord {
  return {
    id: row.id as string,
    banId: row.ban_id as string,
    reason: row.reason as string,
    createdAt: row.created_at as number,
    expiresAt: (row.expires_at as number | null) ?? null,
    revokedAt: (row.revoked_at as number | null) ?? null,
  };
}

function rowToAppeal(row: Record<string, unknown>): AppealRecord {
  return {
    id: row.id as string,
    banId: row.ban_id as string,
    note: row.note as string,
    contact: (row.contact as string | null) ?? null,
    createdAt: row.created_at as number,
    status: row.status as AppealRecord["status"],
  };
}

export class SqliteDurableStore implements DurableStore {
  private db: DatabaseSync;

  constructor() {
    this.db = openDb();
  }

  async insertReport(report: ReportInsert): Promise<ReportRecord> {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO report_snapshots
             (id, report_ref, room_id, reason, note, reporter_hash, partner_hash, message_count, created_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
        )
        .run(
          id,
          report.reportRef,
          report.roomId,
          report.reason,
          report.note,
          report.reporterHash,
          report.partnerHash,
          report.messages.length,
          createdAt,
        );
      for (let i = 0; i < report.messages.length; i++) {
        const message = report.messages[i];
        this.db
          .prepare(`INSERT INTO report_messages (report_id, seq, author_hash, text, sent_at) VALUES (?, ?, ?, ?, ?)`)
          .run(id, i, message.authorHash, message.text, message.sentAt);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return {
      id,
      reportRef: report.reportRef,
      roomId: report.roomId,
      reason: report.reason,
      note: report.note,
      messageCount: report.messages.length,
      createdAt,
      status: "open",
    };
  }

  async listReports(): Promise<ReportRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM report_snapshots ORDER BY created_at DESC LIMIT 200`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToReport);
  }

  async getReport(reportId: string): Promise<(ReportRecord & { reporterHash: string; partnerHash: string }) | null> {
    const row = this.db
      .prepare(`SELECT * FROM report_snapshots WHERE id = ?`)
      .get(reportId) as (Record<string, unknown> & { reporter_hash: string; partner_hash: string }) | undefined;
    if (!row) return null;
    const report = rowToReport(row);
    return { ...report, reporterHash: row.reporter_hash, partnerHash: row.partner_hash };
  }

  async getReportMessages(reportId: string): Promise<Array<{ authorHash: string; text: string; sentAt: number }>> {
    const rows = this.db
      .prepare(`SELECT author_hash, text, sent_at FROM report_messages WHERE report_id = ? ORDER BY seq ASC`)
      .all(reportId) as Array<{ author_hash: string; text: string; sent_at: number }>;
    return rows.map((r) => ({ authorHash: r.author_hash, text: r.text, sentAt: r.sent_at }));
  }

  async setReportStatus(reportId: string, status: ReportRecord["status"]): Promise<void> {
    this.db.prepare(`UPDATE report_snapshots SET status = ? WHERE id = ?`).run(status, reportId);
  }

  async insertBan(identifierHash: string, reason: string, banId: string, durationMs: number | null, now: number): Promise<BanRecord> {
    const id = crypto.randomUUID();
    const expiresAt = durationMs === null ? null : now + durationMs;
    this.db
      .prepare(
        `INSERT INTO bans (id, ban_id, identifier_hash, reason, created_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(id, banId, identifierHash, reason, now, expiresAt);
    return { id, banId, reason, createdAt: now, expiresAt, revokedAt: null };
  }

  async findActiveBan(identifierHashes: string[], now: number): Promise<BanRecord | null> {
    for (const identifierHash of identifierHashes) {
      const row = this.db
        .prepare(
          `SELECT * FROM bans WHERE identifier_hash = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC LIMIT 1`,
        )
        .get(identifierHash, now) as Record<string, unknown> | undefined;
      if (row) return rowToBan(row);
    }
    return null;
  }

  async getBanByBanId(banId: string): Promise<BanRecord | null> {
    const row = this.db
      .prepare(`SELECT * FROM bans WHERE ban_id = ?`)
      .get(banId) as Record<string, unknown> | undefined;
    return row ? rowToBan(row) : null;
  }

  async listBans(): Promise<BanRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM bans ORDER BY created_at DESC LIMIT 200`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToBan);
  }

  async revokeBan(banId: string, now: number): Promise<void> {
    this.db.prepare(`UPDATE bans SET revoked_at = ? WHERE ban_id = ?`).run(now, banId);
  }

  async insertAppeal(input: { banId: string; note: string; contact: string | null; ipHash: string }): Promise<AppealRecord> {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO appeals (id, ban_id, note, contact, ip_hash, created_at, status)
         VALUES (?, ?, ?, ?, ?, ?, 'received')`,
      )
      .run(id, input.banId, input.note, input.contact, input.ipHash, createdAt);
    return {
      id,
      banId: input.banId,
      note: input.note,
      contact: input.contact,
      createdAt,
      status: "received",
    };
  }

  async listAppeals(): Promise<AppealRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM appeals ORDER BY created_at DESC LIMIT 200`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToAppeal);
  }

  async setAppealStatus(appealId: string, status: AppealRecord["status"]): Promise<void> {
    this.db.prepare(`UPDATE appeals SET status = ? WHERE id = ?`).run(status, appealId);
  }
}
