-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0047: half-unit rack heights.
--
-- A mounted device's height (items.units, and the same field on a saved model
-- in item_presets) was a whole number of rack units, 1..50 (ITEM_MAX_UNITS).
-- A12 lets half-height gear be recorded: a height is now a positive multiple
-- of a half unit — 0.5U, 1U, 1.5U, 2U … — from a half unit (RACK_UNIT_STEP) up
-- to 50. A whole-U height is still a multiple of a half unit, so every device
-- and preset recorded before this reads unchanged; only the floor (was 1U) and
-- the step (was a whole unit) move.
--
-- SQLite cannot relax a column CHECK in place, and the table may NOT be rebuilt
-- the 0016 way: D1 runs each migration inside a transaction, where `PRAGMA
-- foreign_keys=OFF` has no effect, so dropping `items` would cascade into
-- connections, item_credentials, and power feeds (the rule in
-- scripts/migrations.test.ts). Instead the CHECK is replaced column-wise, which
-- never drops the table and so never fires a cascade: add the new column, copy
-- the values across, drop the old column, and rename the new one into its
-- place. The column also becomes REAL, to hold the halves; a whole-U value
-- copies across unchanged.

-- items -------------------------------------------------------------------
ALTER TABLE items
  ADD COLUMN units_half REAL CHECK (
    units_half IS NULL
    OR (units_half >= 0.5 AND units_half <= 50 AND units_half * 2 = CAST(units_half * 2 AS INTEGER))
  );
UPDATE items SET units_half = units;
ALTER TABLE items DROP COLUMN units;
ALTER TABLE items RENAME COLUMN units_half TO units;

-- item_presets ------------------------------------------------------------
ALTER TABLE item_presets
  ADD COLUMN units_half REAL CHECK (
    units_half IS NULL
    OR (units_half >= 0.5 AND units_half <= 50 AND units_half * 2 = CAST(units_half * 2 AS INTEGER))
  );
UPDATE item_presets SET units_half = units;
ALTER TABLE item_presets DROP COLUMN units;
ALTER TABLE item_presets RENAME COLUMN units_half TO units;
