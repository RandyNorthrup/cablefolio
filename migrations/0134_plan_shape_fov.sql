-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0134: optional camera field-of-view cone on floor-plan shapes.
-- Stored as a JSON object {"heading":0..359,"angle":10..360,"range":16..1600}
-- for camera markers; NULL for every other shape or a camera without a cone
-- drawn. Purely additive; validated by json_valid() here and cameraFovSchema in
-- the API.

ALTER TABLE plan_shapes
  ADD COLUMN fov TEXT
  CHECK (fov IS NULL OR json_valid(fov));
