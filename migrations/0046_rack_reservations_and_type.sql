-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0046: rack reservations, and a rack's type and role.
--
-- Until now a rack recorded its height (units), physical depth, and how it is
-- mounted (migrations 0006, 0012). NetBox and RackTables also record what kind
-- of rack it is (wall-mount, open-frame, two-post, cabinet) and what part it
-- plays on site (MDF, IDF, AV), and they let a technician reserve a run of
-- units for gear that is coming but not yet installed.
--
-- The type and role extend the existing racks table rather than a parallel one:
-- `kind` is the form factor as a code ('' until set, the way depth and
-- mount_type are '' until set, so every existing rack keeps reading as it did),
-- and `role` is free text for the purpose. A finite CHECK holds the kind's
-- vocabulary; role is bounded by the Zod schema, not the column, the way
-- depth and mount are.
--
-- A reservation belongs to a rack and cascades away with it. It reserves a
-- contiguous range of units (start_unit..end_unit, 1-based from the bottom the
-- way a rack is labeled), carries a label (its purpose) and who it is for, and
-- orders within its rack. The range is whole and sane: both ends are real units
-- (1..100, RACK_MAX_UNITS) and the start is at or below the end.
--
-- Purely additive: two ALTERs that keep every rack row, and one new table with
-- its index. scripts/migrations.test.ts proves the rows survive and the checks
-- hold; test/health.test.ts lists the new table.

ALTER TABLE racks ADD COLUMN kind TEXT NOT NULL DEFAULT '' CHECK (
  kind IN ('', 'wall_mount', 'open_frame', 'two_post', 'cabinet')
);
ALTER TABLE racks ADD COLUMN role TEXT NOT NULL DEFAULT '';

CREATE TABLE rack_reservations (
  id TEXT PRIMARY KEY,
  -- The rack the units are reserved on; deleting it takes its reservations.
  rack_id TEXT NOT NULL REFERENCES racks (id) ON DELETE CASCADE,
  -- The reserved range, 1-based from the bottom; 1..RACK_MAX_UNITS and ordered.
  start_unit INTEGER NOT NULL CHECK (start_unit BETWEEN 1 AND 100),
  end_unit INTEGER NOT NULL CHECK (end_unit BETWEEN 1 AND 100),
  -- 1..RESERVATION_LABEL_MAX_LENGTH: the purpose of the reservation.
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  -- Who the units are held for; empty when not recorded.
  owner TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (start_unit <= end_unit)
);
CREATE INDEX idx_rack_reservations_rack ON rack_reservations (rack_id);
