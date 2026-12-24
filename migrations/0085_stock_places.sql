-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0085: stock places and item movement.
--
-- Where a device physically is before it is installed: the account's
-- warehouse, a van, an office shelf. A stock place belongs to the account
-- and to no client — a spare switch in the van is not the client's yet — so
-- the table carries no `client_id`, and `worker/db/scope.ts` lets its rows
-- through a limited account's estate reads unnarrowed for that reason.
--
-- A stock place is deliberately NOT a container of the tree. `items.property_id`
-- is NOT NULL and `items` is referenced by nine tables, so a container outside
-- every client would mean rebuilding `items` — the rebuild that lost
-- production's only `connections` row at 0016 and that
-- `scripts/migrations.test.ts` now refuses. Instead the device keeps the
-- container it already has (the inventory container `{ propertyId }` already
-- means "not placed at this property yet") and names the place it is sitting
-- in through one nullable column, added with a plain ALTER: nothing is
-- dropped and no ON DELETE action runs.
--
-- `stock_place_id` is ON DELETE SET NULL: removing a van loosens the devices
-- that were in it rather than deleting them. Setting a room or a rack clears
-- it (worker/db/items.ts `moveItem`), which is the last leg of the journey
-- warehouse → van → site → room.

CREATE TABLE stock_places (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('warehouse', 'van', 'office', 'other')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The list is read in the order the places were added, by name within it.
CREATE INDEX idx_stock_places_order ON stock_places (sort_order, name);

ALTER TABLE items ADD COLUMN stock_place_id TEXT REFERENCES stock_places (id) ON DELETE SET NULL;

-- What is in each place: the Stock page's rows, and the count beside each.
CREATE INDEX idx_items_stock_place ON items (stock_place_id)
  WHERE stock_place_id IS NOT NULL;
