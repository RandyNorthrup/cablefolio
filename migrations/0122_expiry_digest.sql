-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0122: the expiry digest, and a due date on checklists.
--
-- `digest_subscriptions` holds who asked for the emailed digest of what is
-- due, and how often: one row per account that opted in, none for anyone who
-- did not (so every existing account starts with the digest off, and nobody
-- is mailed unasked). The digest is built by the scheduled handler from dates
-- already recorded — warranties, support ends, records, circuits' contract
-- ends, article review dates, runs never tested, checklists past their due
-- date — and polls nothing (worker/digest/send.ts).
--
--   `frequency`    'weekly' (sent on Mondays) or 'monthly' (on the 1st);
--   `origin`       the address the person opted in from, so the links in the
--                  mail open this deployment (the scheduled handler has no
--                  request to read it from);
--   `last_period`  the week ('2026-11-16', its Monday) or month ('2026-11') of
--                  the last digest claimed, so each period is sent at most
--                  once even when two scheduled ticks overlap;
--   `last_sent_at` when one last went out, and `last_count` how many things it
--                  listed; a period with nothing due sends nothing and leaves
--                  `last_sent_at` alone.
--
-- An account's row goes with the account. The table does not leave in the
-- export (worker/db/export.ts says why).
--
-- `checklists.due_on` is the day a list should be finished by, or NULL for a
-- list with no date. A list past its day and not complete is on the attention
-- list and in the digest. Existing lists keep NULL: nothing becomes overdue.

CREATE TABLE digest_subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  origin TEXT NOT NULL DEFAULT '',
  last_period TEXT,
  last_sent_at TEXT,
  last_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE checklists ADD COLUMN due_on TEXT
  CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]');

CREATE INDEX idx_checklists_due ON checklists (due_on) WHERE due_on IS NOT NULL AND completed_at IS NULL;
