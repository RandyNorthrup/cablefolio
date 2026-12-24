-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0040: replaying a queued write exactly once.
--
-- Offline editing queues writes made without signal and sends them when the
-- signal is back. A queued operation can be sent twice — the reply is lost on
-- the way home, the app is reopened mid-drain, two tabs drain the same queue —
-- and the second send must not make a second room or tick a step twice.
--
-- Two of the three defences need no table: a create carries the id the
-- client already generated (so the second send finds its own row and is
-- answered with it), and an update carries `If-Match` (so the second send
-- is refused as stale rather than applied again). This table is the third,
-- for everything those two cannot cover — a move, a reorder, a duplicate, a
-- batch of runs, an upload. The client puts a UUID of its own in
-- `Idempotency-Key`; the Worker looks the key up for that account before the
-- route runs, replays the stored status and body on a hit, and stores the
-- reply on a miss.
--
-- `key` is the primary key, so one UUID is one operation across the whole
-- database, and `user_id` is checked on the way in as well: a key minted by
-- one account can never replay another account's reply, and a key whose row
-- belongs to someone else is treated as a miss (the ON CONFLICT clause in
-- worker/db/idempotency.ts only overwrites a row the same account owns).
--
-- `response` is the reply body as it was sent, bounded by
-- IDEMPOTENCY_RESPONSE_MAX_BYTES; a reply past that is answered and simply
-- not stored, and a 204 stores the empty string. `expires_at` is
-- IDEMPOTENCY_TTL_HOURS after the write; the cron handler in
-- worker/index.ts sweeps rows past it, and a lookup ignores an expired row
-- even before the sweep runs, so a stale reply is never replayed.

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY CHECK (length(key) = 36),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (length(method) BETWEEN 1 AND 10),
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 500),
  status INTEGER NOT NULL CHECK (status BETWEEN 100 AND 599),
  response TEXT NOT NULL CHECK (length(response) <= 65536),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_idempotency_keys_user ON idempotency_keys (user_id, created_at);
CREATE INDEX idx_idempotency_keys_expiry ON idempotency_keys (expires_at);
