-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0037: the VLANs and subnets of a property.
--
-- A VLAN was free text on a router ("VLANs: 10 staff, 20 cameras") and a
-- bare tag on every switch port and WAN link, so the same VLAN was typed
-- once per device and nothing said what tag 20 was for or which subnet it
-- carried. `vlans` is that table, one row per VLAN of one property: the
-- 802.1Q tag, a name, the subnet as CIDR text, the gateway, and what the
-- VLAN is for.
--
-- This is documentation, not address management: no DHCP pools, no
-- reservations, no scanning.
--
-- The tag is unique within its property, so a property cannot hold two
-- VLAN 20s; the same tag on another property is another VLAN entirely.
-- That UNIQUE is also the index the lookups use (property, then tag), so
-- there is no second index here. The row goes with its property.
--
-- Subnet, gateway, and purpose are blank rather than NULL: every read
-- treats "not recorded yet" as empty text, as the rest of the map does.
-- Their shapes are checked by the shared schema (shared/schemas/vlan.ts),
-- not by SQL, so the API can say which field is wrong and why.

CREATE TABLE vlans (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  tag INTEGER NOT NULL CHECK (tag BETWEEN 1 AND 4094),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  subnet TEXT NOT NULL DEFAULT '',
  gateway TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (property_id, tag)
);
