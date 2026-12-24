-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0044: floors and the shapes drawn on them.
--
-- Until now a floor plan was a single uploaded image with device pins on it
-- (migration 0038). The competitors (Patchdocs' Location View, System Surveyor,
-- Fieldwire, Meraki) draw: a property has floors, a floor is scaled, rooms are
-- outlined, walls and cable runs are lines, outlets and cameras are markers,
-- and notes are markups.
--
-- A floor belongs to a property and cascades away with it. Its plan is drawn
-- in an abstract unit space (width x height, the same space every shape's
-- points live in), so a shape reads the same on a phone, a desktop, and a
-- printed page — the way a pin is a fraction of its image. An optional
-- underlay is a plan-image attachment (migration 0031); deleting that image
-- clears the reference (ON DELETE SET NULL) rather than the floor, because the
-- drawing outlives the picture it was traced from. The scale is one real
-- length (scale_factor real-world units per plan unit) in one unit (ft or m),
-- both empty until a known distance is measured.
--
-- A shape is a room outline, a wall/line, a marker, or a note. Its geometry is
-- a JSON array of points, validated by json_valid() here and by the Zod
-- schema in shared/schemas/plan-floor.ts before it arrives. A shape may name
-- one node (a room it outlines, or the device/rack/run a marker stands for);
-- the key is polymorphic like a pin's, so no foreign key guards it and the
-- name is read from the node itself when the shapes are listed. The link is
-- whole or absent: node_type and node_id are both set or both null.
--
-- Purely additive: two new tables and their indexes, no table rebuilt, so
-- every existing row is untouched. scripts/migrations.test.ts proves it.

CREATE TABLE floors (
  id TEXT PRIMARY KEY,
  -- The property the floor belongs to; deleting it takes its floors.
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  -- 1..FLOOR_NAME_MAX_LENGTH (shared/constants.ts).
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- The story number, signed so a basement is negative; ordering falls back to
  -- it.
  level INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- The plan image traced under the shapes; SET NULL keeps the drawing when the image goes.
  underlay_attachment_id TEXT REFERENCES attachments (id) ON DELETE SET NULL,
  -- The floor's drawing space, in abstract plan units (PLAN_UNITS_WIDE/HIGH).
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  -- The scale: '' and NULL until a known distance is measured, then a unit and a factor.
  scale_unit TEXT NOT NULL DEFAULT '' CHECK (scale_unit IN ('', 'ft', 'm')),
  scale_factor REAL CHECK (scale_factor IS NULL OR scale_factor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- A unit without a factor, or a factor without a unit, is a half-set scale.
  CHECK ((scale_unit = '') = (scale_factor IS NULL))
);

CREATE INDEX idx_floors_property ON floors (property_id, sort_order);

CREATE TABLE plan_shapes (
  id TEXT PRIMARY KEY,
  -- The floor the shape is drawn on; deleting it takes its shapes.
  floor_id TEXT NOT NULL REFERENCES floors (id) ON DELETE CASCADE,
  -- One of shared/schemas/plan-floor.ts PLAN_SHAPE_KINDS.
  kind TEXT NOT NULL CHECK (kind IN ('room', 'wall', 'marker', 'note')),
  -- A JSON array of { x, y } points in the floor's unit space.
  geometry TEXT NOT NULL CHECK (json_valid(geometry)),
  -- The node this shape names (a room it outlines, a device/rack/run a marker stands for).
  node_type TEXT CHECK (node_type IS NULL OR node_type IN ('room', 'item', 'rack', 'drop')),
  node_id TEXT,
  -- For a marker, what it draws; NULL for a room, wall, or note.
  marker_kind TEXT CHECK (
    marker_kind IS NULL OR marker_kind IN ('outlet', 'camera', 'ap', 'drop', 'device')
  ),
  label TEXT NOT NULL DEFAULT '',
  z INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- A node link is whole or absent: both ends set, or both null.
  CHECK ((node_type IS NULL) = (node_id IS NULL))
);

-- Listing a floor's shapes reads them in draw order; the node index clears a
-- deleted node's marker links without a scan.
CREATE INDEX idx_plan_shapes_floor ON plan_shapes (floor_id, z);
CREATE INDEX idx_plan_shapes_node ON plan_shapes (node_type, node_id);
