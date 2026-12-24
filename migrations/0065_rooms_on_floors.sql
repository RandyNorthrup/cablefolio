-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0065: a room sits on a floor.
--
-- Migration 0044 gave a property floors — a drawing space each, with one plan
-- and the shapes drawn on it — but a room still said which story it was on in a
-- free-text `rooms.floor` label ("Ground", "ground floor", "2"). Two records of
-- the same fact is a defect: the plan editor knows a floor by its row, the room
-- list knows it by a string, and nothing joins them. This makes the floor the
-- level it always should have been: a room points at one floor of its own
-- property by foreign key, and the label stays beside it until every room has
-- been moved over.
--
-- What this does to the rows that already exist, exactly:
--
--   1. `rooms.floor_id` is added, nullable, with ON DELETE SET NULL — deleting
--      a floor unfiles its rooms rather than deleting them, the way deleting a
--      plan image clears a floor's underlay rather than the floor (0044).
--   2. Every distinct non-blank `rooms.floor` label of a property that no floor
--      of that property already answers to, compared case-folded and trimmed,
--      raises one new floor. Its name is the label as the rooms wrote it (the
--      lowest spelling where they disagreed on case), its width and height are
--      the standard drawing space (PLAN_UNITS_WIDE × PLAN_UNITS_HIGH), it has
--      no underlay and no scale, and it is stamped with the oldest and newest
--      stamps of the rooms that named it — so a floor is as old as the rooms
--      on it rather than pretending to have been drawn today. It sorts after
--      the floors the property already had, labels in case-folded order.
--   3. Every room whose label matches a floor of its property, case-folded and
--      trimmed, is linked to it. A room with a blank label, or one whose label
--      is longer than FLOOR_NAME_MAX_LENGTH (60) and so cannot be a floor name,
--      keeps `floor_id` NULL and keeps its text; the room form and the property
--      page read the label until a floor is chosen for it.
--
-- `rooms.floor` is NOT dropped. The two must be readable side by side while
-- estates are migrated, and a label too long to be a floor name has nowhere
-- else to live. No table is rebuilt and no table is dropped, so no cascade can
-- fire and every room, rack, device, and run under it is untouched.
-- scripts/migrations.test.ts proves all of it on a seeded database.
--
-- SQLite cannot express "the floor belongs to the same property as the room",
-- so the foreign key guarantees only that the floor exists; the room routes
-- (worker/routes/rooms.ts, worker/routes/property-import.ts) refuse a floor of
-- another property before the write.
--
-- No new table, so test/health.test.ts's census is unchanged.

ALTER TABLE rooms ADD COLUMN floor_id TEXT REFERENCES floors (id) ON DELETE SET NULL;

-- Step 2: one floor per free-text label a property used and did not already
-- have a floor for. The id is a random UUID v4 in SQL, the shape the Worker's
-- crypto.randomUUID() makes (the idiom migration 0026 introduced), so a floor
-- raised here has the same kind of id as one added through the API.
INSERT INTO floors (
  id, property_id, name, level, sort_order, underlay_attachment_id,
  width, height, scale_unit, scale_factor, created_at, updated_at
)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  labels.property_id,
  labels.name,
  0,
  (SELECT count(*) FROM floors f WHERE f.property_id = labels.property_id)
    + (SELECT count(*) FROM (
         SELECT DISTINCT lower(trim(e.floor)) AS folded
         FROM rooms e
         WHERE e.property_id = labels.property_id
           AND trim(e.floor) <> ''
           AND length(trim(e.floor)) <= 60 -- FLOOR_NAME_MAX_LENGTH
           -- Only the labels this statement is also raising a floor for; a
           -- label the property already has a floor for took its place long ago.
           AND NOT EXISTS (
             SELECT 1 FROM floors g
             WHERE g.property_id = e.property_id AND lower(trim(g.name)) = lower(trim(e.floor))
           )
       ) earlier WHERE earlier.folded < labels.folded),
  NULL,
  1600, -- PLAN_UNITS_WIDE (shared/constants.ts), the standard drawing space
  1200, -- PLAN_UNITS_HIGH
  '',
  NULL,
  labels.created_at,
  labels.updated_at
FROM (
  SELECT
    property_id,
    lower(trim(floor)) AS folded,
    min(trim(floor)) AS name,
    min(created_at) AS created_at,
    max(updated_at) AS updated_at
  FROM rooms
  WHERE trim(floor) <> '' AND length(trim(floor)) <= 60 -- FLOOR_NAME_MAX_LENGTH
  GROUP BY property_id, lower(trim(floor))
) labels
WHERE NOT EXISTS (
  SELECT 1 FROM floors f
  WHERE f.property_id = labels.property_id AND lower(trim(f.name)) = labels.folded
);

-- Step 3: link every room whose label names a floor of its property. A label
-- that matches nothing (blank, or too long to be a floor name) leaves NULL.
UPDATE rooms SET floor_id = (
  SELECT f.id FROM floors f
  WHERE f.property_id = rooms.property_id
    AND lower(trim(f.name)) = lower(trim(rooms.floor))
  ORDER BY f.sort_order, f.id
  LIMIT 1
)
WHERE trim(floor) <> '';

-- Reading a floor's rooms, and clearing a deleted floor's rooms, without a scan.
CREATE INDEX idx_rooms_floor ON rooms (floor_id);
