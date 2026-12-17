-- Neon Postgres schema: durable moderation, bans, appeals.
-- Only low-volume safety records live here. Applied once via the Neon SQL
-- editor, or automatically by the adapter's idempotent migration on boot.

CREATE TABLE IF NOT EXISTS report_snapshots (
  id TEXT PRIMARY KEY,
  report_ref TEXT NOT NULL UNIQUE,            -- human-facing RP-XXXX-XXXX
  room_id TEXT NOT NULL,                       -- random, not identifying
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reporter_hash TEXT NOT NULL,                 -- salted SHA-256
  partner_hash TEXT NOT NULL,                  -- salted SHA-256
  message_count INTEGER NOT NULL,              -- bounded window, max 40
  created_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'         -- open | reviewed | dismissed
);

CREATE TABLE IF NOT EXISTS report_messages (
  report_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  author_hash TEXT NOT NULL,                   -- reporter or partner hash
  text TEXT NOT NULL,                          -- already masked at write time
  sent_at BIGINT NOT NULL,
  PRIMARY KEY (report_id, seq)
);

CREATE TABLE IF NOT EXISTS bans (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL UNIQUE,                 -- human-facing SC-XXXX-XXXX
  identifier_hash TEXT NOT NULL,               -- salted SHA-256 (identity or IP level)
  reason TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT,                            -- NULL = permanent
  revoked_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_bans_identifier ON bans (identifier_hash);

CREATE TABLE IF NOT EXISTS appeals (
  id TEXT PRIMARY KEY,
  ban_id TEXT NOT NULL,
  note TEXT NOT NULL,
  contact TEXT,                                -- optional, explicitly user-provided
  ip_hash TEXT NOT NULL,                       -- salted SHA-256, never raw
  created_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received'      -- received | upheld | lifted
);

-- Invariant: no table in this schema ever stores a raw IP address, an e-mail,
-- or a profile. Every identifier arrives pre-hashed with a server-side salt.
