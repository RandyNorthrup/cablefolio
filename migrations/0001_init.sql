-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0001: initial schema for Project Map.
--
-- Hierarchy: clients → properties → rooms (self-referencing for sub-rooms)
--            rooms → racks, items, cable_drops; racks → items.
-- Every child row cascades on delete so removing a client removes its whole
-- subtree. Photos are polymorphic (node_type + node_id) and are removed by
-- application code, which must also delete the R2 objects.
--
-- Timestamps are ISO-8601 UTC text. Ids are random URL-safe strings generated
-- by the Worker. JSON columns are validated by json_valid() at the database
-- and by Zod schemas in shared/ before they get here.

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE properties (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  address_line1 TEXT NOT NULL DEFAULT '',
  address_line2 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_properties_client ON properties (client_id);

CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  -- NULL for a top-level room; a room id for a sub-room. Depth is unbounded.
  parent_room_id TEXT REFERENCES rooms (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  floor TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (parent_room_id IS NULL OR parent_room_id <> id)
);
CREATE INDEX idx_rooms_property ON rooms (property_id);
CREATE INDEX idx_rooms_parent ON rooms (parent_room_id);

CREATE TABLE racks (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Free text such as "12U wall mount"; no U-position layout (brief).
  size_label TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_racks_room ON racks (room_id);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  -- Exactly one container: a room or a rack.
  room_id TEXT REFERENCES rooms (id) ON DELETE CASCADE,
  rack_id TEXT REFERENCES racks (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (
    type IN (
      'access_point', 'router', 'firewall', 'switch', 'camera', 'nvr', 'ups', 'pdu',
      'modem_ont', 'controller', 'server_nas', 'other',
      'patch_panel', 'blank_panel', 'shelf', 'drawer', 'cable_manager', 'power_strip'
    )
  ),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  make TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  serial TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  firmware TEXT NOT NULL DEFAULT '',
  location_note TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  -- Type-specific fields (switch ports, SSIDs, camera resolution…), shaped by
  -- the per-type Zod schema in shared/.
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  -- Free-form [{ "key": "...", "value": "..." }] extras.
  extras TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(extras)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((room_id IS NULL) <> (rack_id IS NULL)),
  -- Rack-only types can never sit directly in a room.
  CHECK (
    type NOT IN ('patch_panel', 'blank_panel', 'shelf', 'drawer', 'cable_manager', 'power_strip')
    OR rack_id IS NOT NULL
  )
);
CREATE INDEX idx_items_room ON items (room_id);
CREATE INDEX idx_items_rack ON items (rack_id);

CREATE TABLE cable_drops (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  length_value REAL CHECK (length_value IS NULL OR length_value >= 0),
  length_unit TEXT NOT NULL DEFAULT 'ft' CHECK (length_unit IN ('ft', 'm')),
  cable_type TEXT NOT NULL DEFAULT '',
  termination_type TEXT NOT NULL DEFAULT '',
  -- Origin: free text always available, plus an optional link to a tree node.
  from_location_text TEXT NOT NULL DEFAULT '',
  from_node_type TEXT CHECK (from_node_type IS NULL OR from_node_type IN ('room', 'rack', 'item')),
  from_node_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((from_node_type IS NULL) = (from_node_id IS NULL))
);
CREATE INDEX idx_cable_drops_room ON cable_drops (room_id);

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL CHECK (node_type IN ('room', 'rack', 'item')),
  node_id TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  width INTEGER,
  height INTEGER,
  caption TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_photos_node ON photos (node_type, node_id);

CREATE TABLE credentials (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  username TEXT NOT NULL DEFAULT '',
  -- AES-256-GCM ciphertext and IV, base64url. Never stored or logged in clear.
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_credentials_item ON credentials (item_id);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  node_type TEXT,
  node_id TEXT,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_audit_log_at ON audit_log (at);

CREATE TABLE login_attempts (
  id TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  success INTEGER NOT NULL CHECK (success IN (0, 1))
);
CREATE INDEX idx_login_attempts_ip_time ON login_attempts (ip, attempted_at);
CREATE INDEX idx_login_attempts_time ON login_attempts (attempted_at);
