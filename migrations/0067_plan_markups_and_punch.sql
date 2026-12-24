-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0067: markups and punch pins on a floor plan.
--
-- The drawing surface from migration 0044 draws what is there: rooms, walls,
-- markers, and a note. Fieldwire and D-Tools also draw what is *said about* it
-- — a freehand line round a cable route, an arrow pointing at the panel, a
-- revision cloud round the part of the sheet that changed — and a punch pin: a
-- task or a deficiency, dropped where it is, tied to the commissioning step it
-- belongs to, with a photo of what is wrong.
--
-- Three things are added here.
--
--   * `kind` gains 'line' (a freehand polyline), 'arrow' (a polyline with a
--     head on its last point), and 'cloud' (a closed polygon drawn with a
--     scalloped stroke). They are markup, not structure: they name no node and
--     move no device, which is why they are shape kinds beside 'note' rather
--     than another marker.
--
--   * `marker_kind` gains 'punch'. A punch pin is a marker like the others —
--     it sits at a point, it is dragged, it is drawn on the plan and in the
--     report — and its text lives in the `label` every shape already has.
--
--   * `checklist_item_id` ties a punch pin to one step of one of the
--     property's checklists (migration 0032). ON DELETE SET NULL: deleting a
--     checklist takes its steps, and a pin whose step goes is untied rather
--     than erased, because the deficiency is still on the wall.
--
-- SQLite cannot relax a column CHECK in place, and `plan_shapes` must NOT be
-- rebuilt: D1 runs each migration inside a transaction where `PRAGMA
-- foreign_keys=OFF` has no effect, so dropping and recreating a table fires the
-- ON DELETE actions of everything that references it (the rule in
-- scripts/migrations.test.ts). Both CHECKs are replaced column-wise instead,
-- exactly the way migration 0061 replaced `attachments.kind`: add the new
-- column, copy the values across, drop the old column, rename the new one into
-- its place. No table is dropped, so no cascade can fire, and every shape drawn
-- before this keeps its kind.
--
-- The indexes `idx_plan_shapes_floor` and `idx_plan_shapes_node` name neither
-- column, and the table CHECK ties only node_type to node_id, so dropping each
-- old column is safe.
--
-- No new table, so test/health.test.ts's census is unchanged.

-- NOT NULL is kept, which an added column may do as long as it has a non-null
-- default; the default is only what the column holds for the instant between
-- the ALTER and the UPDATE below, and every shape then takes its real kind back.
ALTER TABLE plan_shapes
  ADD COLUMN kind_markup TEXT NOT NULL DEFAULT 'note' CHECK (
    kind_markup IN ('room', 'wall', 'marker', 'note', 'line', 'arrow', 'cloud')
  );
UPDATE plan_shapes SET kind_markup = kind;
ALTER TABLE plan_shapes DROP COLUMN kind;
ALTER TABLE plan_shapes RENAME COLUMN kind_markup TO kind;

-- The marker vocabulary gains the punch pin. This column is nullable (only a
-- marker carries one), so the copy needs no default to stand in.
ALTER TABLE plan_shapes
  ADD COLUMN marker_kind_punch TEXT CHECK (
    marker_kind_punch IS NULL
      OR marker_kind_punch IN ('outlet', 'camera', 'ap', 'drop', 'device', 'punch')
  );
UPDATE plan_shapes SET marker_kind_punch = marker_kind;
ALTER TABLE plan_shapes DROP COLUMN marker_kind;
ALTER TABLE plan_shapes RENAME COLUMN marker_kind_punch TO marker_kind;

-- The checklist step a punch pin stands for; null when it stands alone. The
-- step must belong to a checklist of the floor's own property, which SQLite
-- cannot say in a foreign key — worker/routes/plan-floors.ts refuses any other
-- before the write.
ALTER TABLE plan_shapes
  ADD COLUMN checklist_item_id TEXT REFERENCES checklist_items (id) ON DELETE SET NULL;

-- Finding a step's pins, and clearing a deleted step's pins, without a scan.
CREATE INDEX idx_plan_shapes_checklist_item ON plan_shapes (checklist_item_id);
