-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0015: an item belongs to a property (its inventory) and may sit
-- unplaced — in neither a room nor a rack — until it is assigned. This adds
-- property_id and relaxes the "exactly one container" rule to "at most one",
-- so an item can wait in inventory. Rack-only parts still never sit directly
-- in a room (they are racked or unplaced).
--
-- SQLite cannot alter a CHECK in place, so the table is rebuilt. Foreign keys
-- are turned OFF around the rebuild (OUTSIDE a transaction) so dropping the
-- old table does not cascade-delete the connections and photos that point at
-- it; they keep their rows and, once the new table takes the name, their
-- foreign keys resolve to it again (verified with PRAGMA foreign_key_check).
-- Apply to a backup or preview database first: the rebuild is safe only while
-- foreign_keys is genuinely OFF for the drop.

PRAGMA foreign_keys=OFF;

CREATE TABLE items_new (
  id TEXT PRIMARY KEY,
  -- Every item belongs to a property; that property's items are its inventory.
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  -- At most one container: a room or a rack. Neither means the item is in
  -- inventory, waiting to be assigned.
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
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  extras TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(extras)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  units INTEGER CHECK (units IS NULL OR units BETWEEN 1 AND 50),
  parent_item_id TEXT REFERENCES items_new (id) ON DELETE CASCADE,
  CHECK (NOT (room_id IS NOT NULL AND rack_id IS NOT NULL)),
  -- Rack-only parts are racked or unplaced, never loose in a room.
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
  i.id,
  COALESCE(
    (SELECT r.property_id FROM rooms r WHERE r.id = i.room_id),
    (SELECT ro.property_id FROM racks rk JOIN rooms ro ON rk.room_id = ro.id WHERE rk.id = i.rack_id)
  ),
  i.room_id, i.rack_id, i.type, i.name, i.make, i.model, i.serial, i.ip_address,
  i.mac_address, i.firmware, i.location_note, i.notes, i.details, i.extras, i.sort_order,
  i.created_at, i.updated_at, i.units, i.parent_item_id
FROM items i;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX idx_items_room ON items (room_id);
CREATE INDEX idx_items_rack ON items (rack_id);
CREATE INDEX idx_items_parent ON items (parent_item_id);
CREATE INDEX idx_items_property ON items (property_id);

PRAGMA foreign_keys=ON;
