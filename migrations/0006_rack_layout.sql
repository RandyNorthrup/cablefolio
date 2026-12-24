-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0006: the rack as an elevation. A rack has a height in rack
-- units; a mounted item has a height in U and is drawn at the position its
-- order gives it, top to bottom. A shelf or drawer can hold items of its
-- own (`parent_item_id`): those sit inside the shelf's block instead of
-- taking rack units, and go with the shelf when it is moved or deleted.
-- Heights are nullable: "not set" is drawn as 1U and flagged, never
-- silently chosen.

ALTER TABLE racks ADD COLUMN units INTEGER CHECK (units IS NULL OR units BETWEEN 1 AND 100);
ALTER TABLE items ADD COLUMN units INTEGER CHECK (units IS NULL OR units BETWEEN 1 AND 50);
ALTER TABLE items ADD COLUMN parent_item_id TEXT REFERENCES items (id) ON DELETE CASCADE;
CREATE INDEX idx_items_parent ON items (parent_item_id);
