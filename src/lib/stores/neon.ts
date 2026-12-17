/**
 * Production durable store on Neon Postgres via the official serverless
 * driver over HTTP. The driver is imported lazily so the sandbox bundle
 * stays dependency-free; production installs @neondatabase/serverless.
 *
 * Only moderation data lives here: report snapshots, bans, appeals. Nothing
 * in this store contains a raw IP address — every identifier arrives as a
 * salted SHA-256 hash from the server security layer.
 */

import "server-only";
import { neon } from "@neondatabase/serverless";
import type { AppealRecord, BanRecord, ReportRecord } from "../types";
import type { DurableStore, ReportInsert } from "./interfaces";

type QueryFn = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const CACHE = globalThis as unknown as { __scNeonQuery?: QueryFn };

async function getQueryFn(url: string): Promise<QueryFn> {
  if (CACHE.__scNeonQuery) return CACHE.__scNeonQuery;
  const sql = neon(url);
  const queryFn: QueryFn = async (text, params) => {
    const rows = await sql.query(text, params);
    return Array.isArray(rows) ? rows : [];
  };
  CACHE.__scNeonQuery = queryFn;
  return queryFn;
}

const MIGRATION = `
CREATE TABLE IF NOT EXISTS report_snapshots (
  id TEXT PRIMARY KEY,
  report_ref TEXT NOT NULL UNIQUE,
  room_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reporter_hash TEXT NOT NULL,
  partner_hash TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  created_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS report_messages (
  report_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  text TEXT NOT NULL,
  sent_at BIGINT NOT NULL,
  PRIMARY KEY (report_id, seq)
);
CREATE TABLE IF NOT EXISTS bans (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL UNIQUE,
  identifier_hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT,
  revoked_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_bans_identifier ON bans (identifier_hash);
CREATE TABLE IF NOT EXISTS appeals (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL,
  note TEXT NOT NULL,
  contact TEXT,
  ip_hash TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received'
);
`;

function rowToReport(row: Record<string, unknown>): ReportRecord {
  return {
    id: String(row.id),
    reportRef: String(row.report_ref),
    roomId: String(row.room_id),
    reason: row.reason as ReportRecord["reason"],
    note: String(row.note ?? ""),
    messageCount: Number(row.message_count),
    createdAt: Number(row.created_at),
    status: row.status as ReportRecord["status"],
  };
}

function rowToBan(row: Record<string, unknown>): BanRecord {
  return {
    id: String(row.id),
    banId: String(row.ban_id),
    reason: String(row.reason),
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
  };
}

function rowToAppeal(row: Record<string, unknown>): AppealRecord {
  return {
    id: String(row.id),
    banId: String(row.ban_id),
    note: String(row.note),
    contact: row.contact === null ? null : String(row.contact),
    createdAt: Number(row.created_at),
    status: row.status as AppealRecord["status"],
  };
}

export class NeonDurableStore implements DurableStore {
  private query: QueryFn;
  private ready: Promise<void>;

  constructor(private url: string) {
    this.query = async () => {
      throw new Error("Neon is not connected yet.");
    };
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    const queryFn = await getQueryFn(this.url);
    this.query = queryFn;
    // Idempotent migration; safe to run on every cold start.
    await queryFn(MIGRATION, []);
  }

  private async q(text: string, params: unknown[]): Promise<Record<string, unknown>[]> {
    await this.ready;
    return this.query(text, params);
  }

  async insertReport(report: ReportInsert): Promise<ReportRecord> {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    await this.q(
      `INSERT INTO report_snapshots
         (id, report_ref, room_id, reason, note, reporter_hash, partner_hash, message_count, created_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open')`,
      [
        id,
        report.reportRef,
        report.roomId,
        report.reason,
        report.note,
        report.reporterHash,
        report.partnerHash,
        report.messages.length,
        createdAt,
      ],
    );
    for (let i = 0; i < report.messages.length; i++) {
      await this.q(
        `INSERT INTO report_messages (report_id, seq, author_hash, text, sent_at) VALUES ($1, $2, $3, $4, $5)`,
        [id, i, report.messages[i].authorHash, report.messages[i].text, report.messages[i].sentAt],
      );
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
    const rows = await this.q(`SELECT * FROM report_snapshots ORDER BY created_at DESC LIMIT 200`, []);
    return rows.map(rowToReport);
  }

  async getReport(reportId: string): Promise<(ReportRecord & { reporterHash: string; partnerHash: string }) | null> {
    const rows = await this.q(`SELECT * FROM report_snapshots WHERE id = $1 LIMIT 1`, [reportId]);
    if (!rows[0]) return null;
    const report = rowToReport(rows[0]);
    return { ...report, reporterHash: String(rows[0].reporter_hash), partnerHash: String(rows[0].partner_hash) };
  }

  async getReportMessages(reportId: string): Promise<Array<{ authorHash: string; text: string; sentAt: number }>> {
    const rows = await this.q(
      `SELECT author_hash, text, sent_at FROM report_messages WHERE report_id = $1 ORDER BY seq ASC`,
      [reportId],
    );
    return rows.map((row) => ({
      authorHash: String(row.author_hash),
      text: String(row.text),
      sentAt: Number(row.sent_at),
    }));
  }

  async setReportStatus(reportId: string, status: ReportRecord["status"]): Promise<void> {
    await this.q(`UPDATE report_snapshots SET status = $1 WHERE id = $2`, [status, reportId]);
  }

  async insertBan(identifierHash: string, reason: string, banId: string, durationMs: number | null, now: number): Promise<BanRecord> {
    const id = crypto.randomUUID();
    const expiresAt = durationMs === null ? null : now + durationMs;
    await this.q(
      `INSERT INTO bans (id, ban_id, identifier_hash, reason, created_at, expires_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULL)`,
      [id, banId, identifierHash, reason, now, expiresAt],
    );
    return { id, banId, reason, createdAt: now, expiresAt, revokedAt: null };
  }

  async findActiveBan(identifierHashes: string[], now: number): Promise<BanRecord | null> {
    for (const identifierHash of identifierHashes) {
      const rows = await this.q(
        `SELECT * FROM bans WHERE identifier_hash = $1 AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > $2) ORDER BY created_at DESC LIMIT 1`,
        [identifierHash, now],
      );
      if (rows[0]) return rowToBan(rows[0]);
    }
    return null;
  }

  async getBanByBanId(banId: string): Promise<BanRecord | null> {
    const rows = await this.q(`SELECT * FROM bans WHERE ban_id = $1 LIMIT 1`, [banId]);
    return rows[0] ? rowToBan(rows[0]) : null;
  }

  async listBans(): Promise<BanRecord[]> {
    const rows = await this.q(`SELECT * FROM bans ORDER BY created_at DESC LIMIT 200`, []);
    return rows.map(rowToBan);
  }

  async revokeBan(banId: string, now: number): Promise<void> {
    await this.q(`UPDATE bans SET revoked_at = $1 WHERE ban_id = $2`, [now, banId]);
  }

  async insertAppeal(input: { banId: string; note: string; contact: string | null; ipHash: string }): Promise<AppealRecord> {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    await this.q(
      `INSERT INTO appeals (id, ban_id, note, contact, ip_hash, created_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'received')`,
      [id, input.banId, input.note, input.contact, input.ipHash, createdAt],
    );
    return { id, banId: input.banId, note: input.note, contact: input.contact, createdAt, status: "received" };
  }

  async listAppeals(): Promise<AppealRecord[]> {
    const rows = await this.q(`SELECT * FROM appeals ORDER BY created_at DESC LIMIT 200`, []);
    return rows.map(rowToAppeal);
  }

  async setAppealStatus(appealId: string, status: AppealRecord["status"]): Promise<void> {
    await this.q(`UPDATE appeals SET status = $1 WHERE id = $2`, [status, appealId]);
  }
}
