-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0038: pins on a floor plan.
--
-- Every documentation product a technician might otherwise buy (Meraki, System
-- Surveyor, Patchdocs, the NetBox and Nautobot plugins) lets someone upload a
-- picture of a floor and drop devices onto it. None of them is a drawing
-- canvas: the plan is a raster image and each device is an x/y position on it.
--
-- The plan itself is already a row: an attachment of kind 'plan' whose
-- content type is an image (migration 0031). A pin joins that attachment to
-- one node beneath the plan's own node — an item, a rack, or a cable drop —
-- at a position given as fractions of the image's width and height, so the
-- pin stays where it was put whatever size the image is drawn at (a phone
-- column, a desktop panel, a printed report).
--
-- ON DELETE CASCADE from the attachment: deleting a plan for good takes its
-- pins with it. There is no foreign key on the pinned node, whose key is
-- polymorphic the way a photo's, a note's, and an attachment's are; the
-- cascade in worker/db/cascade.ts removes a deleted node's pins in the same
-- batch as the node. UNIQUE (attachment_id, node_type, node_id): one node is
-- pinned at most once on one plan, so placing it again moves the pin it has.

CREATE TABLE plan_pins (
  id TEXT PRIMARY KEY,
  -- The plan image; deleting it for good deletes its pins.
  attachment_id TEXT NOT NULL REFERENCES attachments (id) ON DELETE CASCADE,
  -- One of shared/schemas/plan.ts PLAN_PIN_NODE_TYPES.
  node_type TEXT NOT NULL CHECK (node_type IN ('item', 'rack', 'drop')),
  node_id TEXT NOT NULL,
  -- Fractions of the image's width and height, 0 at the left/top edge.
  x REAL NOT NULL CHECK (x >= 0 AND x <= 1),
  y REAL NOT NULL CHECK (y >= 0 AND y <= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (attachment_id, node_type, node_id)
);

-- Reading a plan lists its pins; deleting a node clears the pins that point
-- at it, wherever they were placed.
CREATE INDEX idx_plan_pins_node ON plan_pins (node_type, node_id);
