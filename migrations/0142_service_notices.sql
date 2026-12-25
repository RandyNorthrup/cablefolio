-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0142: service notices, the operator's mail to every organization.
--
-- A service promises its customers notice of a price rise, a new subprocessor,
-- a change to the terms, or planned maintenance. `service_notices` holds what
-- was said, when, by whom, and how many people and organizations it was
-- addressed to. It is the evidence that the promise was kept, so nothing
-- deletes it, and its counts of what was sent and what failed stay right after
-- the people it went to are gone.
--
-- `service_notice_deliveries` holds one row for each person, however many
-- organizations they manage. It names the account and holds no address: the
-- address is read when the mail is sent, and the row goes with the account
-- (ON DELETE CASCADE), as it does when an organization is purged and its
-- people's accounts with it. A row is 'waiting' until the scheduled job claims
-- it, and 'sending' until that job says what came of it. 'sent', 'failed', and
-- 'skipped' (no longer an owner or admin by the time it was their turn) are
-- final. The trigger counts the first two on the notice in the same statement,
-- so a row is never final and uncounted.

CREATE TABLE service_notices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL
    CHECK (kind IN ('terms', 'prices', 'subprocessors', 'maintenance', 'security', 'other')),
  subject TEXT NOT NULL CHECK (length(trim(subject)) >= 1 AND length(subject) <= 150),
  body TEXT NOT NULL CHECK (length(trim(body)) >= 1 AND length(body) <= 10000),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL,
  created_at TEXT NOT NULL,
  organizations INTEGER NOT NULL CHECK (organizations >= 0),
  recipients INTEGER NOT NULL CHECK (recipients >= 0),
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent >= 0),
  failed INTEGER NOT NULL DEFAULT 0 CHECK (failed >= 0)
);

CREATE INDEX idx_service_notices_created ON service_notices (created_at DESC);

CREATE TABLE service_notice_deliveries (
  notice_id TEXT NOT NULL REFERENCES service_notices(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT NOT NULL,
  claimed_at TEXT,
  settled_at TEXT,
  PRIMARY KEY (notice_id, user_id)
);

CREATE INDEX idx_service_notice_deliveries_due ON service_notice_deliveries (status, next_attempt_at);
CREATE INDEX idx_service_notice_deliveries_user ON service_notice_deliveries (user_id);

CREATE TRIGGER trg_service_notice_deliveries_count
AFTER UPDATE OF status ON service_notice_deliveries
FOR EACH ROW
WHEN NEW.status <> OLD.status AND NEW.status IN ('sent', 'failed')
BEGIN
  UPDATE service_notices
  SET sent = sent + (NEW.status = 'sent'), failed = failed + (NEW.status = 'failed')
  WHERE id = NEW.notice_id;
END;
