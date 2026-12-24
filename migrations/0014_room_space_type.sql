-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0014: a space is either an interior room (the default) or an
-- external location — a pole, pedestal, or wall mount outside the building.
-- It holds racks, items, and drops just like a room; the type only changes
-- how it reads and draws. Existing rooms stay interior.

ALTER TABLE rooms ADD COLUMN space_type TEXT NOT NULL DEFAULT 'interior';
