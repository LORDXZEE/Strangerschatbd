-- strangerschatbd — canonical D1 schema
-- Database: strangerschatbd (07b9f08c-c498-4d86-96be-33dc941a4c69)
-- Idempotent: safe to run repeatedly.
--
-- This file is the single source of truth for BOTH the ephemeral
-- (matchmaking / rooms / rate limits) and durable (moderation) domains.
-- The legacy Postgres-shaped tables are dropped and replaced.

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------------
-- Matchmaking & rooms (ephemeral)
-- ------------------------------------------------------------------

DROP TABLE IF EXISTS queue_entries;
CREATE TABLE queue_entries (
  id               TEXT PRIMARY KEY,
  session_hash     TEXT NOT NULL,
  user_id          TEXT,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  status           TEXT NOT NULL DEFAULT 'waiting',
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  expires_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_queue_status_created ON queue_entries(status, created_at);
CREATE INDEX IF NOT EXISTS idx_queue_session        ON queue_entries(session_hash);
CREATE INDEX IF NOT EXISTS idx_queue_user           ON queue_entries(user_id);

DROP TABLE IF EXISTS rooms;
CREATE TABLE rooms (
  id         TEXT PRIMARY KEY,
  status     TEXT NOT NULL DEFAULT 'live',
  created_at INTEGER NOT NULL,
  closed_at  INTEGER,
  meta_json  TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_rooms_status_created ON rooms(status, created_at);

DROP TABLE IF EXISTS room_participants;
CREATE TABLE room_participants (
  room_id      TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  user_id      TEXT,
  role         TEXT NOT NULL,
  joined_at    INTEGER NOT NULL,
  left_at      INTEGER,
  PRIMARY KEY (room_id, session_hash)
);
CREATE INDEX IF NOT EXISTS idx_rp_room    ON room_participants(room_id);
CREATE INDEX IF NOT EXISTS idx_rp_session ON room_participants(session_hash);
CREATE INDEX IF NOT EXISTS idx_rp_user    ON room_participants(user_id);

DROP TABLE IF EXISTS rate_windows;
CREATE TABLE rate_windows (
  bucket_key   TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (bucket_key, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_bucket ON rate_windows(bucket_key);

-- ------------------------------------------------------------------
-- Live chat fallback / sync metadata
-- ------------------------------------------------------------------

DROP TABLE IF EXISTS live_messages;
CREATE TABLE live_messages (
  id          TEXT PRIMARY KEY,
  room_id     TEXT NOT NULL,
  sender_hash TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lm_room_created ON live_messages(room_id, created_at);

DROP TABLE IF EXISTS typing_state;
CREATE TABLE typing_state (
  room_id      TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  is_typing    INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (room_id, session_hash)
);
CREATE INDEX IF NOT EXISTS idx_typing_room ON typing_state(room_id);

-- ------------------------------------------------------------------
-- Moderation & safety (durable — replaces Neon)
-- ------------------------------------------------------------------

DROP TABLE IF EXISTS report_snapshots;
CREATE TABLE report_snapshots (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  reporter_hash TEXT NOT NULL,
  reported_hash TEXT NOT NULL,
  reason        TEXT NOT NULL,
  payload_json  TEXT NOT NULL DEFAULT '{}',
  status        TEXT NOT NULL DEFAULT 'open',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rs_status_created ON report_snapshots(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rs_room           ON report_snapshots(room_id);

DROP TABLE IF EXISTS report_messages;
CREATE TABLE report_messages (
  id          TEXT PRIMARY KEY,
  report_id   TEXT NOT NULL,
  sender_hash TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rm_report ON report_messages(report_id);

DROP TABLE IF EXISTS bans;
CREATE TABLE bans (
  id          TEXT PRIMARY KEY,
  ban_id      TEXT NOT NULL UNIQUE,
  target_hash TEXT NOT NULL,
  user_id     TEXT,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  expires_at  INTEGER,
  created_at  INTEGER NOT NULL,
  revoked_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bans_target         ON bans(target_hash);
CREATE INDEX IF NOT EXISTS idx_bans_status_created ON bans(status, created_at);
CREATE INDEX IF NOT EXISTS idx_bans_user           ON bans(user_id);

DROP TABLE IF EXISTS appeals;
CREATE TABLE appeals (
  id              TEXT PRIMARY KEY,
  appeal_id       TEXT NOT NULL UNIQUE,
  ban_id          TEXT NOT NULL,
  appellant_hash  TEXT NOT NULL,
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'received',
  resolution_note TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_status_created ON appeals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_appeals_ban            ON appeals(ban_id);
