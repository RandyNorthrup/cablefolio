-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0099: top-down U numbering, chosen per rack.
--
-- A rack's units have always been counted from the bottom, the way most racks
-- are labeled. Some racks are labeled from the top (Device42 calls them
-- descending), and a technician reading "U3" off the rail has to find the same
-- U3 in the drawing, the reservations, the labels, and the report.
--
-- What is stored does not change: a device's place is still its order in the
-- rack, and a reservation's range is still 1-based from the bottom. This adds
-- only the choice of which end the shown numbers count from, so the drawing,
-- the reservation form, the labels, and the report map to and from it.
--
-- Purely additive: one ALTER that keeps every rack row and reads 'bottom' for
-- each, so every rack recorded before it draws exactly as it did. The CHECK
-- holds the vocabulary of RACK_NUMBERINGS in shared/constants.ts.
-- scripts/migrations.test.ts proves the rows survive and the check holds.

ALTER TABLE racks ADD COLUMN numbering TEXT NOT NULL DEFAULT 'bottom' CHECK (
  numbering IN ('bottom', 'top')
);
