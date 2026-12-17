-- Cloudflare D1 schema: ephemeral matchmaking, pairing, and rate limits.
-- Applied with: wrangler d1 execute DB --file docs/d1-schema.sql

CREATE TABLE IF NOT EXISTS queue_entries (
  session_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'waiting',      -- waiting | matched | left
  tags TEXT NOT NULL DEFAULT '[]',             -- JSON array, max 6 whitelisted values
  region TEXT NOT NULL,                        -- worldwide | bangladesh
  language TEXT NOT NULL,                      -- any | bangla | english
  joined_at INTEGER NOT NULL,
  matched_room TEXT,
  identity_hash TEXT NOT NULL,                 -- salted SHA-256, never a raw IP
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_queue_status ON queue_entries(status, joined_at);

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'live',          -- live | grace | closed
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
  role TEXT NOT NULL,                          -- a | b
  token TEXT NOT NULL,                         -- one-time reconnect token, purged with the room
  online INTEGER NOT NULL DEFAULT 0,
  left_at INTEGER,
  PRIMARY KEY (room_id, session_id)
);

CREATE TABLE IF NOT EXISTS rate_windows (
  bucket TEXT NOT NULL,                        -- e.g. join:{identityHash}, msg:{sessionId}
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

-- Housekeeping is done opportunistically on each join (sweepStale):
--   waiting entries not polled for 30s and matched entries older than 30
--   minutes are deleted; rate windows older than 1h are deleted.
-- Rooms and participants rows are deleted the moment a room closes; nothing
-- in this database is durable beyond the life of a conversation.
