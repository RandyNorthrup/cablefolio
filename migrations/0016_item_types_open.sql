-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0016: the items table no longer lists every item type in a CHECK.
-- The registry in shared/item-types.ts is the one source of item types and
-- the API validates every write against it; repeating the list here meant a
-- table rebuild for every new type (this one adds computers, phones,
-- printers and wall-mount patch panels). The rack-only rule stays, because
-- it guards a relationship the database owns.
--
-- Same rebuild recipe as 0015: foreign keys OFF outside a transaction so the
-- DROP does not cascade into connections and photos; verified afterwards
-- with PRAGMA foreign_key_check. Apply to a backup or preview database first.

PRAGMA foreign_keys=OFF;

CREATE TABLE items_new (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms (id) ON DELETE CASCADE,
  rack_id TEXT REFERENCES racks (id) ON DELETE CASCADE,
  -- One of the ids in shared/item-types.ts; the Worker refuses anything else.
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  make TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  serial TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  mac_address TEXT NOT NULL DEFAULT '',
  firmware TEXT NOT NULL DEFAULT '',
  location_note TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  extras TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(extras)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  units INTEGER CHECK (units IS NULL OR units BETWEEN 1 AND 50),
  parent_item_id TEXT REFERENCES items_new (id) ON DELETE CASCADE,
  CHECK (NOT (room_id IS NOT NULL AND rack_id IS NOT NULL)),
  -- Rack-only parts are racked or unplaced, never loose in a room. A
  -- wall-mount patch panel is not one of them: it hangs in a room.
  CHECK (
    type NOT IN ('patch_panel', 'blank_panel', 'shelf', 'drawer', 'cable_manager', 'power_strip')
    OR room_id IS NULL
  )
);

INSERT INTO items_new (
  id, property_id, room_id, rack_id, type, name, make, model, serial, ip_address,
  mac_address, firmware, location_note, notes, details, extras, sort_order,
  created_at, updated_at, units, parent_item_id
)
SELECT
  id, property_id, room_id, rack_id, type, name, make, model, serial, ip_address,
  mac_address, firmware, location_note, notes, details, extras, sort_order,
  created_at, updated_at, units, parent_item_id
FROM items;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX idx_items_room ON items (room_id);
CREATE INDEX idx_items_rack ON items (rack_id);
CREATE INDEX idx_items_parent ON items (parent_item_id);
CREATE INDEX idx_items_property ON items (property_id);

PRAGMA foreign_keys=ON;
