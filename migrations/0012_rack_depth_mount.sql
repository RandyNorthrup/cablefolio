-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0012: a rack records its physical depth and how it is mounted
-- (wall, floor-standing, or ceiling), replacing the free-text "size" that
-- duplicated the height. The old size_label is dropped; depth and mount are
-- chosen from standard lists in the form.

ALTER TABLE racks ADD COLUMN depth TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN mount_type TEXT NOT NULL DEFAULT '';
ALTER TABLE racks DROP COLUMN size_label;
