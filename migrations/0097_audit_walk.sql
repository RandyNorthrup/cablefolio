-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0097: the audit walk and "last verified".
--
-- Nothing recorded when a device was last seen on site. A technician on a
-- service visit now starts an audit of the property, then scans each label
-- (or taps an NFC tag, or ticks a row) as they walk past it; every one is
-- stamped verified with the moment and the person, and a history row. The
-- nodes a technician walks past are the rooms, the racks, the devices
-- (panels are devices), and the runs, so those four tables carry the stamp.
--
-- `verified_by` is the person's shown name copied onto the row, the way a
-- note keeps its author's name, so "Last verified 3 Mar 2026 by Nora" still
-- reads after the account is gone. Each stamp is written without moving the
-- row's `updated_at`: a tick on an audit is not an edit of the device, and a
-- colleague saving the device's form at the same moment must not be told it
-- went stale. The history row reports the node to the sync manifest instead.
--
-- The audit itself is a pair of columns on the property: when the walk that
-- is under way started and who started it (NULL when none is), and when the
-- last one finished. "Not yet seen this visit" is every node whose stamp is
-- older than the start; the attention list judges only properties that have
-- finished an audit at least once.
--
-- Every column is nullable or has a constant default, so SQLite adds them in
-- place without a rebuild.

ALTER TABLE rooms ADD COLUMN verified_at TEXT;
ALTER TABLE rooms ADD COLUMN verified_by TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN verified_at TEXT;
ALTER TABLE racks ADD COLUMN verified_by TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN verified_at TEXT;
ALTER TABLE items ADD COLUMN verified_by TEXT NOT NULL DEFAULT '';
ALTER TABLE cable_drops ADD COLUMN verified_at TEXT;
ALTER TABLE cable_drops ADD COLUMN verified_by TEXT NOT NULL DEFAULT '';

ALTER TABLE properties ADD COLUMN audit_started_at TEXT;
ALTER TABLE properties ADD COLUMN audit_started_by TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN audited_at TEXT;
