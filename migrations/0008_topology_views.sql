-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0008: saved topology views. A view is a named way of looking at
-- a client's topology map: the whole client or one property, the rooms to
-- draw (empty = every room), and the link media to draw (empty = every
-- medium). Views belong to the client and go with it; a view that named a
-- property which was later removed falls back to the whole client.

CREATE TABLE topology_views (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  property_id TEXT REFERENCES properties (id) ON DELETE SET NULL,
  room_ids TEXT NOT NULL DEFAULT '[]',
  media TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (client_id, name)
);

CREATE INDEX idx_topology_views_client ON topology_views (client_id);
