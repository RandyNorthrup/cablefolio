-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0025: a property can carry photos and knows where it is.
--
-- Photos hung off rooms, racks, and items; the table's CHECK named those
-- three. A property (the building, the street front, the meter cupboard)
-- is at least as worth a picture, so the CHECK goes the way the item-type
-- list went in 0016: the registry in shared/schemas/photo.ts is the one
-- list of node types and the API validates every write against it. No
-- foreign key ever pointed at photos, so the rebuild needs no
-- foreign-keys-off recipe; the rows are copied as they are.
--
-- `latitude` and `longitude` are what the address geocodes to when the
-- Worker has a Mapbox token (worker/geocode/mapbox.ts), null otherwise; the
-- map on the property page and the directions link use them when present
-- and the address text when not.

CREATE TABLE photos_new (
  id TEXT PRIMARY KEY,
  -- One of shared/schemas/photo.ts PHOTO_NODE_TYPES; the Worker refuses anything else.
  node_type TEXT NOT NULL CHECK (length(node_type) BETWEEN 1 AND 20),
  node_id TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  thumb_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  caption TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

INSERT INTO photos_new (
  id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at
)
SELECT
  id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at
FROM photos;

DROP TABLE photos;
ALTER TABLE photos_new RENAME TO photos;

CREATE INDEX idx_photos_node ON photos (node_type, node_id);

ALTER TABLE properties ADD COLUMN latitude REAL;
ALTER TABLE properties ADD COLUMN longitude REAL;
