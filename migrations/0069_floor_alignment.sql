-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0069: a floor's plan can be placed on the map.
--
-- A property is geocoded to one point, so its map picture is a pin on an
-- address. The plan drawn over that address knows where everything is relative
-- to everything else, but nothing ties the two together: a camera at the far
-- corner of the building is drawn 400 plan units from the door and appears on
-- the map at the same place as the door.
--
-- Meraki solves this by asking for two points: tap two places on the plan, say
-- where each of them is on the earth, and every other point on that floor
-- follows from the similarity (rotation, scale, and offset) the pair fixes.
--
--   * `alignment` holds exactly that: a JSON object with two entries, each a
--     plan point and its latitude and longitude, validated by json_valid()
--     here and by the Zod schema in shared/schemas/plan-floor.ts before it
--     arrives. It is nullable and stays null: alignment is optional, and a
--     floor without one draws, prints and works exactly as it did.
--
-- Two points are enough because a floor plan is flat and drawn to one scale,
-- so the map from plan units to the earth is a similarity — no shear, no
-- perspective. A third point would over-determine it and invite the app to
-- average away a mistake instead of saying the two points disagree.
--
-- What this does to existing rows: every floor gets the column at NULL, which
-- is what each of them is — a floor nobody has aligned. Nothing is rebuilt,
-- nothing is dropped, and no cascade can fire.
--
-- No new table, so test/health.test.ts's census is unchanged.

ALTER TABLE floors
  ADD COLUMN alignment TEXT CHECK (alignment IS NULL OR json_valid(alignment));
