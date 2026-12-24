-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0126: the expiry digest belongs to a membership, not to a person.
--
-- `digest_subscriptions` (0122, from `main`) holds one row per account. On this
-- branch a person may belong to several organizations, and a digest lists the
-- dated records of one of them: what is due in that organization, under the
-- client scope the person has there. So the subscription is kept per membership
-- — keyed by (organization_id, user_id) and referencing the membership itself —
-- and leaving or being removed from an organization ends that organization's
-- digest with the membership (ON DELETE CASCADE), while a digest from another
-- organization goes on.
--
-- The key changes, so the table is made again: nothing references it by foreign
-- key (the rule in scripts/migrations.test.ts), and its rows are copied across.
-- An existing subscription is filed under the account's first membership — the
-- default organization, for every account on the installation this branch is
-- cut over from — keeping how often it comes, the address it was opted in from,
-- and the last period it was sent for, so the move never sends a period twice.
-- An account with no membership has no organization whose records it could be
-- sent, and its row is not copied.
--
-- Migration order: this sorts after main's 0120-0123.

CREATE TABLE digest_subscriptions_by_membership (
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  origin TEXT NOT NULL DEFAULT '',
  last_period TEXT,
  last_sent_at TEXT,
  last_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES memberships (organization_id, user_id) ON DELETE CASCADE
);

INSERT INTO digest_subscriptions_by_membership
  (organization_id, user_id, frequency, origin, last_period, last_sent_at, last_count, created_at, updated_at)
SELECT m.organization_id, s.user_id, s.frequency, s.origin, s.last_period, s.last_sent_at,
       s.last_count, s.created_at, s.updated_at
FROM digest_subscriptions s
JOIN memberships m ON m.user_id = s.user_id
  AND m.organization_id = (
    SELECT first.organization_id FROM memberships first
    WHERE first.user_id = s.user_id
    ORDER BY first.created_at, first.organization_id LIMIT 1
  );

DROP TABLE digest_subscriptions;

ALTER TABLE digest_subscriptions_by_membership RENAME TO digest_subscriptions;

CREATE INDEX idx_digest_subscriptions_user ON digest_subscriptions (user_id);
