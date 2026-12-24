-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0058: WLANs as records of the client, broadcast by access points
-- and joined by wireless devices.
--
-- An SSID was free text on each access point ("Acme, Acme-Guest"), so the same
-- WLAN was typed once per AP, nothing said which VLAN it landed on or how it
-- was secured, and nothing could say which APs broadcast it. `wlans` is that
-- record, one row per WLAN of one client: the SSID, the band it is broadcast
-- on, how it is secured, the VLAN it maps to, and the notes beside it.
--
-- The AP's `details.ssids` becomes a list of WLAN ids rather than a list of
-- names (shared/item-types.ts, field kind `wlans`), so renaming an SSID
-- renames it everywhere it is broadcast. Every existing SSID name becomes a
-- row of its client's table, and each AP's text is replaced by the ids of the
-- rows its names became — nothing typed is lost, and nothing is invented: a
-- migrated WLAN carries its name and nothing else, because nothing else was
-- ever recorded.
--
-- A wireless device joins a WLAN through `details.wirelessWlan`, one id; a
-- device recorded before this has no such key and reads unchanged.
--
-- Purely additive: one new table, and an edit to the `details` JSON of the
-- items that carried SSIDs. Nothing is dropped (the rule in
-- scripts/migrations.test.ts); test/health.test.ts lists the table.

CREATE TABLE wlans (
  id TEXT PRIMARY KEY,
  -- The client the WLAN belongs to; a WLAN spans that client's properties the
  -- way a client-wide VLAN does (migration 0057).
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- The SSID as broadcast; at most 32 octets on the air (WLAN_SSID_MAX_LENGTH).
  ssid TEXT NOT NULL CHECK (length(ssid) BETWEEN 1 AND 32),
  -- One of shared/constants.ts WLAN_BANDS, or '' while nobody has recorded one.
  band TEXT NOT NULL DEFAULT '',
  -- One of shared/constants.ts WLAN_SECURITY_MODES, or '' until it is known.
  security TEXT NOT NULL DEFAULT '',
  -- The VLAN the WLAN lands on; the VLAN going leaves the WLAN without one
  -- rather than taking the WLAN with it.
  vlan_id TEXT REFERENCES vlans (id) ON DELETE SET NULL,
  -- Whether the SSID is hidden (not beaconed); 0 unless said.
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One row per SSID per client, whatever case it is typed in: two APs
-- broadcasting "Acme" and "ACME" are broadcasting one WLAN.
CREATE UNIQUE INDEX idx_wlans_client_ssid ON wlans (client_id, ssid COLLATE NOCASE);
CREATE INDEX idx_wlans_vlan ON wlans (vlan_id);

-- Every SSID name any device of a client carries, split off the comma list it
-- was typed as. The trailing comma the head row appends lets the walk stop on
-- an empty remainder rather than needing a separate last-name case. A plain
-- table rather than a TEMP one: a migration's statements may not share one
-- connection, and the temp schema would not survive that.
CREATE TABLE ssid_names AS
WITH RECURSIVE parts(item_id, client_id, rest, name) AS (
  SELECT i.id, p.client_id, json_extract(i.details, '$.ssids') || ',', ''
  FROM items i JOIN properties p ON p.id = i.property_id
  WHERE json_extract(i.details, '$.ssids') IS NOT NULL
    AND trim(json_extract(i.details, '$.ssids')) <> ''
  UNION ALL
  SELECT item_id, client_id, substr(rest, instr(rest, ',') + 1),
         trim(substr(rest, 1, instr(rest, ',') - 1))
  FROM parts WHERE rest <> ''
)
SELECT item_id, client_id, name FROM parts WHERE name <> '';

-- One WLAN row per distinct name per client, with a UUID the API's schema
-- accepts (the same generator migration 0026 used for the notes it created).
-- The name kept is the one the first device typed: selecting min(rowid)
-- beside the bare `name` makes SQLite take that row's spelling, so "Acme" and
-- "ACME" become one WLAN called what it was first called.
INSERT INTO wlans (id, client_id, ssid, created_at, updated_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  first_use.client_id,
  first_use.name,
  '2026-09-15T00:00:00.000Z',
  '2026-09-15T00:00:00.000Z'
FROM (
  SELECT client_id, name, min(rowid) AS first_row
  FROM ssid_names
  GROUP BY client_id, lower(name)
) first_use;

-- Each device's text becomes the ids of the rows its names became, in the
-- order it listed them.
UPDATE items
SET details = json_set(
  items.details,
  '$.ssids',
  json((
    SELECT '[' || group_concat('"' || w.id || '"', ',') || ']'
    FROM ssid_names n
    JOIN wlans w ON w.client_id = n.client_id AND lower(w.ssid) = lower(n.name)
    WHERE n.item_id = items.id
  ))
)
WHERE items.id IN (SELECT item_id FROM ssid_names);

-- A device whose SSID cell was blank (or only separators) loses the key
-- outright: the field now holds a list, and an empty string is not one.
UPDATE items
SET details = json_remove(items.details, '$.ssids')
WHERE json_extract(items.details, '$.ssids') IS NOT NULL
  AND items.id NOT IN (SELECT item_id FROM ssid_names);

-- A device model preset is client-agnostic — it is a model, not a site — so a
-- WLAN id could never belong on one. The SSID text some presets carried is
-- dropped rather than converted: a preset says what a U6-Pro is, and the
-- networks it broadcasts belong to the device it becomes, which the form fills
-- in from its own client's table.
UPDATE item_presets
SET details = json_remove(details, '$.ssids')
WHERE json_extract(details, '$.ssids') IS NOT NULL;

-- The scratch table has done its work; nothing references it.
DROP TABLE ssid_names;
