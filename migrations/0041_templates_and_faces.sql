-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0041: device template layouts, and rack item faces.
--
-- This turns a device model preset into a template by giving it a FACE LAYOUT:
-- the front and back faces of the model, each a set of port groups (a
-- connector, a name prefix, a counting direction, a grid of rows × columns
-- whose port numbers are computed), text fields, and icons, at a height of
-- 1-8U. The layout is one JSON blob on the preset, validated on write against
-- shared/schemas/template-layout.ts; NULL on a preset that is not a template,
-- so every preset recorded before B1 reads unchanged. The port fields
-- B2/C2/C3/C4 add live inside each device's `details` JSON
-- (shared/item-types.ts portSchema), so they need no column here.
--
-- It gives a rack item a FACE and a DEPTH: `face` is which side of the rack it
-- sits on (front by default, as every existing item does), and `full_depth`
-- says it occupies both faces. The move/add rules refuse a rear device that a
-- full-depth device already blocks (worker/routes/rules.ts); the elevation
-- itself is redrawn by a later wave, so this is data only.
--
-- Neither statement drops a table, so no foreign-key cascade fires (the rule
-- in scripts/migrations.test.ts, learned from the 0016 incident).

ALTER TABLE item_presets
  ADD COLUMN layout TEXT CHECK (layout IS NULL OR json_valid(layout));

ALTER TABLE items
  ADD COLUMN face TEXT NOT NULL DEFAULT 'front' CHECK (face IN ('front', 'back'));

ALTER TABLE items
  ADD COLUMN full_depth INTEGER NOT NULL DEFAULT 0 CHECK (full_depth IN (0, 1));
