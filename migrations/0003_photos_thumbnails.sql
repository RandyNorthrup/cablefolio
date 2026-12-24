-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0003: photos carry the key of their thumbnail and always know
-- their pixel size and real content type, all derived on the Worker from
-- the uploaded bytes. The table was empty everywhere (photo upload ships
-- with this migration), so it is recreated rather than altered.

DROP TABLE photos;

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL CHECK (node_type IN ('room', 'rack', 'item')),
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

CREATE INDEX idx_photos_node ON photos (node_type, node_id);
