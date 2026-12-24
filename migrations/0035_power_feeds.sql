-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0035: which outlet powers which device.
--
-- A UPS records its VA, outlets, and runtime and a PDU its type, but not
-- what is plugged into which outlet, so nobody could say what goes down
-- when a UPS fails. A power feed is one such cord: the source (a UPS, PDU,
-- or power strip), the 1-based outlet it comes out of, and the device it
-- powers, which must be an item of the same property (the Worker enforces
-- the type and property rules; see shared/power.ts).
--
-- Outlets and devices are consumed the way switch ports are: one feed per
-- outlet, and one feed per device (a device with redundant power supplies
-- is out of scope — record the feed that matters). The upper bound matches
-- OUTLET_MAX in shared/constants.ts; scripts/migrations.test.ts holds the
-- two together. Deleting a client, a source, or a fed device takes its
-- feeds with it through the foreign keys.

CREATE TABLE power_feeds (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  source_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  outlet INTEGER NOT NULL CHECK (outlet BETWEEN 1 AND 96),
  fed_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK (source_item_id <> fed_item_id)
);

CREATE INDEX idx_power_feeds_client ON power_feeds (client_id);
CREATE UNIQUE INDEX idx_power_feeds_outlet ON power_feeds (source_item_id, outlet);
CREATE UNIQUE INDEX idx_power_feeds_fed ON power_feeds (fed_item_id);
