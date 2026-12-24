-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0057: a VLAN is defined once for a client and shared by its
-- properties.
--
-- Until now a VLAN row belonged to exactly one property, so a client running
-- the same VLAN 20 at four sites typed it in four times and nothing said they
-- were the same VLAN. `vlans` now carries the client it belongs to and a
-- property that may be null: a row with a property is that property's own
-- VLAN, exactly as before, and a row without one is the client's, offered on
-- every property of that client and on every port of its devices.
--
-- `notes` joins `purpose`: the purpose is the one-line "what it is for" the
-- table has always shown, the notes are the paragraph beside it (what routes
-- into it, which controller owns it, why the tag was chosen).
--
-- The same row gains the cells the address work needs, since a VLAN row is one
-- row per subnet: the IPv6 subnet and gateway beside the IPv4 pair, and the two
-- ends of the DHCP range the router hands out of this subnet (whose
-- reservations are migration 0059). All blank until someone records them, like
-- `subnet` and `gateway` before them, and their shapes are checked by
-- shared/schemas/vlan.ts rather than by SQL so the API can say which field is
-- wrong and why.
--
-- SQLite cannot drop the NOT NULL on `property_id` in place. No table
-- references `vlans` at this migration, so this copies every existing column
-- unchanged into a new table and replaces the leaf, the way migration 0052
-- replaced `records` (the rule in scripts/migrations.test.ts: never drop a
-- table another table references). `wlans` (migration 0058) is created after
-- this, so nothing is pointing at `vlans` while it is replaced.
--
-- The old table constraint UNIQUE (property_id, tag) becomes two partial
-- unique indexes: a tag is unique within its property, and a client-wide tag
-- is unique within its client. The same tag at two properties of one client
-- stays two VLANs, as it always has; a client-wide tag that clashes with a
-- property's own is refused by the API with a sentence (worker/routes/vlans.ts),
-- since SQLite cannot express "unique across both scopes" as one index.

CREATE TABLE vlans_new (
  id TEXT PRIMARY KEY,
  -- The client the VLAN belongs to; every row has one, and it goes with it.
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- One property's own VLAN, or NULL for one shared by the whole client.
  property_id TEXT REFERENCES properties (id) ON DELETE CASCADE,
  tag INTEGER NOT NULL CHECK (tag BETWEEN 1 AND 4094),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  subnet TEXT NOT NULL DEFAULT '',
  gateway TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  -- The paragraph beside the purpose; VLAN_NOTES_MAX_LENGTH in shared/constants.ts.
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  -- The IPv6 subnet and gateway of the same VLAN.
  subnet6 TEXT NOT NULL DEFAULT '',
  gateway6 TEXT NOT NULL DEFAULT '',
  -- The two ends of the DHCP range handed out of this subnet.
  dhcp_start TEXT NOT NULL DEFAULT '',
  dhcp_end TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Every existing row keeps its property and gains the client above it.
INSERT INTO vlans_new (id, client_id, property_id, tag, name, subnet, gateway, purpose, sort_order, created_at, updated_at)
SELECT v.id, p.client_id, v.property_id, v.tag, v.name, v.subnet, v.gateway, v.purpose,
       v.sort_order, v.created_at, v.updated_at
FROM vlans v JOIN properties p ON p.id = v.property_id;

DROP TABLE vlans;
ALTER TABLE vlans_new RENAME TO vlans;

CREATE UNIQUE INDEX idx_vlans_property_tag ON vlans (property_id, tag) WHERE property_id IS NOT NULL;
CREATE UNIQUE INDEX idx_vlans_client_tag ON vlans (client_id, tag) WHERE property_id IS NULL;
CREATE INDEX idx_vlans_client ON vlans (client_id, tag);
