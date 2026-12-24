-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0101: when a tester took a reading, and which record a vault reveal
-- opened.
--
-- Tester result files. A tester's export stamps every test with the tester's
-- own date and time ("10/01/2026 2:03:15 PM"). A reading kept only the day, so
-- a re-imported file could not be told apart from a second test of the same run
-- on the same day. `tested_at` keeps the tester's clock time as a local date
-- and time without a zone ('YYYY-MM-DDTHH:MM' or with ':SS'), since a tester
-- records neither; `tested_on` stays the day and keeps meaning what it always
-- has. A reading typed by hand has no time and reads NULL, as does every
-- reading recorded before this migration.
--
-- T2 — credential exposure. A vault reveal is a security audit row, whose
-- `detail` names the entry for a person ("Router admin (Network device)") but
-- not by id, so an offboarding report could not say for certain which entry an
-- account opened. `subject_id` is the id of the record an event is about when
-- that record is not an account (a vault entry, for `vault_revealed`); NULL for
-- every other event and for every row written before this migration, which the
-- report traces by the name in `detail` instead.
--
-- The exposure report reads each account's reveals from the change history by
-- action and then asks, per revealed record, whether it was changed after the
-- reveal; `idx_changes_action_node` answers both without a scan of the whole
-- history.
--
-- Purely additive: two nullable columns and one index; every row is kept as it
-- was. scripts/migrations.test.ts proves the rows survive and the check holds.

-- A time is always of the reading's own day, so the two can never disagree.
-- (The pattern stays under D1's 50-byte cap on a LIKE or GLOB pattern; the
-- day half is held to `tested_on`, which the app writes as a real date.)
ALTER TABLE cable_readings ADD COLUMN tested_at TEXT CHECK (
  tested_at IS NULL
  OR (
    length(tested_at) IN (16, 19)
    AND tested_at GLOB '????-??-??T[0-2][0-9]:[0-5][0-9]*'
    AND tested_on IS NOT NULL
    AND substr(tested_at, 1, 10) = tested_on
  )
);

ALTER TABLE audit_events ADD COLUMN subject_id TEXT;

CREATE INDEX idx_changes_action_node ON changes (action, node_id, at);
