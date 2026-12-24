-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0019: server-side sessions. Until now a session was only a
-- signed cookie: signing out cleared the browser's copy but a stolen token
-- stayed valid for its full 30 days, and there was no way to see or end
-- a session from another device. Every session now has a row: the cookie
-- carries the row's id in its signed payload, a request is served only
-- while the row exists, has not passed its absolute expiry, and has been
-- seen within the idle limit, and signing out (or "sign out everywhere",
-- or an admin removing someone's access) deletes rows. `user_agent` and
-- `ip` are kept so the account's session list can say which device each
-- one is; both are what the request presented, kept as-is and truncated.
-- Timestamps are ISO-8601 text like every other table.

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);
