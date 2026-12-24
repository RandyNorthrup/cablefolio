-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0034: device model presets.
--
-- A technician types the same device again at every site: the make, the
-- model, the height in rack units, the port count, the PoE budget, the
-- radios. `item_presets` records that typing once under a name, so adding
-- the next one of those devices is a pick from a list instead. A preset is
-- a template, not a map node: it belongs to no client, property, or room,
-- carries nothing that identifies one device (no serial, address, MAC,
-- name, or credentials), and never appears in the tree, the search index,
-- or the change history — presets are recorded in the security audit log
-- instead.
--
-- `type` is one of the ids in shared/item-types.ts, expressed the way
-- `items.type` has been since migration 0016: the registry is the list and
-- the Worker refuses anything else, so a new device type is one entry
-- there rather than a table rebuild here. `details` and `extras` hold the
-- same JSON the item of that type would, validated on write against
-- detailsSchemaFor(type). `units` is the height in rack units, bounded as
-- an item's is, or NULL for a device that is not mounted.
--
-- `created_by` is the account that saved it, kept for the "made by" column
-- and the rule that lets its maker edit or remove it; the username is
-- copied beside it so the row still reads once the account is gone, and
-- the id becomes NULL rather than taking the preset with it. Names are
-- unique without regard to case, so "UniFi USW-24" cannot be saved twice.

CREATE TABLE item_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- One of the ids in shared/item-types.ts; the Worker refuses anything else.
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 40),
  make TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  units INTEGER CHECK (units IS NULL OR units BETWEEN 1 AND 50),
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  extras TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(extras)),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_item_presets_name ON item_presets (lower(name));
CREATE INDEX idx_item_presets_type ON item_presets (type, name);
