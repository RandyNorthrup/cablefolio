-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0020: the security audit log. The change history (0007) says
-- what happened to the map; nothing said what happened to the accounts.
-- Every sign-in (and failed attempt, and lockout), sign-out, session
-- revocation, password change or reset, account creation, change, or
-- removal, ownership transfer, credential-key rotation, and data export
-- now leaves one row: when, which action, who did it, to whom, from which
-- address and browser, and a short note. Rows are never updated or
-- deleted by the app. There is no foreign key to `users` on purpose: the
-- log outlives the accounts it describes, so ids and usernames are copied.
-- `detail` is plain text for a person to read and never carries a
-- password, token, or secret.

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT,
  actor_username TEXT NOT NULL DEFAULT '',
  target_id TEXT,
  target_username TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_audit_events_at ON audit_events (at);
CREATE INDEX idx_audit_events_actor ON audit_events (actor_id, at);
