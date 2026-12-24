-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0051: every tree node gets a distinct short path segment. UUIDs,
-- display names, cable IDs, links and credentials stay intact. The
-- node_identifiers view supplies one namespace across different child kinds.
-- SQLite triggers allocate and validate in the write transaction, including
-- imports, copies and moves; concurrent requests cannot choose the same
-- generated ID. Existing rows are assigned IDs once below, preserving names
-- from migrated systems.

ALTER TABLE items ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

CREATE TABLE naming_schemes (
  -- One account-wide scheme; the fixed key keeps it a single row.
  id TEXT PRIMARY KEY CHECK (id = 'account'),
  -- What sits between the prefix and the number ('' → SW01, '-' → SW-01).
  separator TEXT NOT NULL DEFAULT '',
  -- Digits the number is padded to (SW01 is two).
  pad INTEGER NOT NULL DEFAULT 2 CHECK (pad BETWEEN 1 AND 6),
  -- Enforce uppercase IDs when enabled; path-safe characters always apply.
  enforced INTEGER NOT NULL DEFAULT 1 CHECK (enforced IN (0, 1)),
  -- Fully resolved per-type prefixes, keyed by node kind or device type.
  -- Sparse API overrides are merged with defaults before this row is written.
  prefixes TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(prefixes)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE clients ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

ALTER TABLE properties ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

ALTER TABLE rooms ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

ALTER TABLE racks ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

ALTER TABLE cable_drops ADD COLUMN identifier TEXT NOT NULL DEFAULT '';

INSERT INTO naming_schemes (id, prefixes, created_at, updated_at) VALUES ('account', '{"client":"CL","property":"PR","room":"RM","rack":"RK","drop":"DR","access_point":"AP","router":"RTR","firewall":"FW","switch":"SW","camera":"CAM","nvr":"NVR","ups":"UPS","pdu":"PDU","modem_ont":"MDM","controller":"CTL","server_nas":"SRV","computer":"PC","phone":"PH","printer":"PRN","wall_patch_panel":"WPP","outlet":"TO","other":"DEV","patch_panel":"PP","blank_panel":"BLK","shelf":"SHF","drawer":"DRW","cable_manager":"CM","power_strip":"PS"}', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

-- workerd limits each compound SELECT to five terms; two groups keep this view within that limit.
CREATE VIEW node_identifiers AS
SELECT * FROM (
SELECT 'client' AS node_type, id, 'root' AS parent, 'client' AS naming_type, identifier FROM clients
UNION ALL
SELECT 'property' AS node_type, id, 'client:' || client_id AS parent, 'property' AS naming_type, identifier FROM properties
UNION ALL
SELECT 'room' AS node_type, id, CASE WHEN parent_room_id IS NULL THEN 'property:' || property_id ELSE 'room:' || parent_room_id END AS parent, 'room' AS naming_type, identifier FROM rooms
)
UNION ALL
SELECT * FROM (
SELECT 'rack' AS node_type, id, 'room:' || room_id AS parent, 'rack' AS naming_type, identifier FROM racks
UNION ALL
SELECT 'item' AS node_type, id, CASE WHEN port_parent_item_id IS NOT NULL THEN 'port:' || port_parent_item_id || ':' || port_parent_port WHEN parent_item_id IS NOT NULL THEN 'item:' || parent_item_id WHEN rack_id IS NOT NULL THEN 'rack:' || rack_id WHEN room_id IS NOT NULL THEN 'room:' || room_id ELSE 'property:' || property_id END AS parent, type AS naming_type, identifier FROM items
UNION ALL
SELECT 'drop' AS node_type, id, 'room:' || room_id AS parent, 'drop' AS naming_type, identifier FROM cable_drops
);

CREATE TRIGGER clients_identifier_check_insert BEFORE INSERT ON clients
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('root')
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'client' OR id <> NEW.id)
  );
END;
CREATE TRIGGER clients_identifier_generate_insert AFTER INSERT ON clients
WHEN NEW.identifier = ''
BEGIN
  UPDATE clients SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('root')
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'client') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER clients_identifier_check_update BEFORE UPDATE OF identifier ON clients
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('root')
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'client' OR id <> NEW.id)
  );
END;
CREATE TRIGGER clients_identifier_generate_update AFTER UPDATE OF identifier ON clients
WHEN NEW.identifier = ''
BEGIN
  UPDATE clients SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('root')
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'client') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_clients_identifier ON clients(identifier COLLATE NOCASE);

CREATE TRIGGER properties_identifier_check_insert BEFORE INSERT ON properties
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('client:' || NEW.client_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'property' OR id <> NEW.id)
  );
END;
CREATE TRIGGER properties_identifier_generate_insert AFTER INSERT ON properties
WHEN NEW.identifier = ''
BEGIN
  UPDATE properties SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('client:' || NEW.client_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'property') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER properties_identifier_check_update BEFORE UPDATE OF identifier, client_id ON properties
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('client:' || NEW.client_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'property' OR id <> NEW.id)
  );
END;
CREATE TRIGGER properties_identifier_generate_update AFTER UPDATE OF identifier, client_id ON properties
WHEN NEW.identifier = ''
BEGIN
  UPDATE properties SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('client:' || NEW.client_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'property') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_properties_identifier ON properties(identifier COLLATE NOCASE);

CREATE TRIGGER rooms_identifier_check_insert BEFORE INSERT ON rooms
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.parent_room_id IS NULL THEN 'property:' || NEW.property_id ELSE 'room:' || NEW.parent_room_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'room' OR id <> NEW.id)
  );
END;
CREATE TRIGGER rooms_identifier_generate_insert AFTER INSERT ON rooms
WHEN NEW.identifier = ''
BEGIN
  UPDATE rooms SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = (CASE WHEN NEW.parent_room_id IS NULL THEN 'property:' || NEW.property_id ELSE 'room:' || NEW.parent_room_id END)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'room') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER rooms_identifier_check_update BEFORE UPDATE OF identifier, property_id, parent_room_id ON rooms
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.parent_room_id IS NULL THEN 'property:' || NEW.property_id ELSE 'room:' || NEW.parent_room_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'room' OR id <> NEW.id)
  );
END;
CREATE TRIGGER rooms_identifier_generate_update AFTER UPDATE OF identifier, property_id, parent_room_id ON rooms
WHEN NEW.identifier = ''
BEGIN
  UPDATE rooms SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = (CASE WHEN NEW.parent_room_id IS NULL THEN 'property:' || NEW.property_id ELSE 'room:' || NEW.parent_room_id END)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'room') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_rooms_identifier ON rooms(identifier COLLATE NOCASE);

CREATE TRIGGER racks_identifier_check_insert BEFORE INSERT ON racks
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'rack' OR id <> NEW.id)
  );
END;
CREATE TRIGGER racks_identifier_generate_insert AFTER INSERT ON racks
WHEN NEW.identifier = ''
BEGIN
  UPDATE racks SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'rack') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER racks_identifier_check_update BEFORE UPDATE OF identifier, room_id ON racks
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'rack' OR id <> NEW.id)
  );
END;
CREATE TRIGGER racks_identifier_generate_update AFTER UPDATE OF identifier, room_id ON racks
WHEN NEW.identifier = ''
BEGIN
  UPDATE racks SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'rack') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_racks_identifier ON racks(identifier COLLATE NOCASE);

CREATE TRIGGER items_identifier_check_insert BEFORE INSERT ON items
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.port_parent_item_id IS NOT NULL THEN 'port:' || NEW.port_parent_item_id || ':' || NEW.port_parent_port WHEN NEW.parent_item_id IS NOT NULL THEN 'item:' || NEW.parent_item_id WHEN NEW.rack_id IS NOT NULL THEN 'rack:' || NEW.rack_id WHEN NEW.room_id IS NOT NULL THEN 'room:' || NEW.room_id ELSE 'property:' || NEW.property_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'item' OR id <> NEW.id)
  );
END;
CREATE TRIGGER items_identifier_generate_insert AFTER INSERT ON items
WHEN NEW.identifier = ''
BEGIN
  UPDATE items SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = (CASE WHEN NEW.port_parent_item_id IS NOT NULL THEN 'port:' || NEW.port_parent_item_id || ':' || NEW.port_parent_port WHEN NEW.parent_item_id IS NOT NULL THEN 'item:' || NEW.parent_item_id WHEN NEW.rack_id IS NOT NULL THEN 'rack:' || NEW.rack_id WHEN NEW.room_id IS NOT NULL THEN 'room:' || NEW.room_id ELSE 'property:' || NEW.property_id END)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || NEW.type) || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER items_identifier_check_update BEFORE UPDATE OF identifier, property_id, room_id, rack_id, parent_item_id, port_parent_item_id, port_parent_port ON items
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.port_parent_item_id IS NOT NULL THEN 'port:' || NEW.port_parent_item_id || ':' || NEW.port_parent_port WHEN NEW.parent_item_id IS NOT NULL THEN 'item:' || NEW.parent_item_id WHEN NEW.rack_id IS NOT NULL THEN 'rack:' || NEW.rack_id WHEN NEW.room_id IS NOT NULL THEN 'room:' || NEW.room_id ELSE 'property:' || NEW.property_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'item' OR id <> NEW.id)
  );
END;
CREATE TRIGGER items_identifier_generate_update AFTER UPDATE OF identifier, property_id, room_id, rack_id, parent_item_id, port_parent_item_id, port_parent_port ON items
WHEN NEW.identifier = ''
BEGIN
  UPDATE items SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = (CASE WHEN NEW.port_parent_item_id IS NOT NULL THEN 'port:' || NEW.port_parent_item_id || ':' || NEW.port_parent_port WHEN NEW.parent_item_id IS NOT NULL THEN 'item:' || NEW.parent_item_id WHEN NEW.rack_id IS NOT NULL THEN 'rack:' || NEW.rack_id WHEN NEW.room_id IS NOT NULL THEN 'room:' || NEW.room_id ELSE 'property:' || NEW.property_id END)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || NEW.type) || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_items_identifier ON items(identifier COLLATE NOCASE);

CREATE TRIGGER cable_drops_identifier_check_insert BEFORE INSERT ON cable_drops
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'drop' OR id <> NEW.id)
  );
END;
CREATE TRIGGER cable_drops_identifier_generate_insert AFTER INSERT ON cable_drops
WHEN NEW.identifier = ''
BEGIN
  UPDATE cable_drops SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'drop') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER cable_drops_identifier_check_update BEFORE UPDATE OF identifier, room_id ON cable_drops
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM naming_schemes WHERE id = 'account') = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'drop' OR id <> NEW.id)
  );
END;
CREATE TRIGGER cable_drops_identifier_generate_update AFTER UPDATE OF identifier, room_id ON cable_drops
WHEN NEW.identifier = ''
BEGIN
  UPDATE cable_drops SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'drop') || separator AS base, pad
      FROM naming_schemes WHERE id = 'account')
  ) WHERE id = NEW.id;
END;

CREATE INDEX idx_cable_drops_identifier ON cable_drops(identifier COLLATE NOCASE);

-- Backfill once using the same transactional allocator as subsequent writes.
-- Advancing the version makes old offline copies refresh and stale queued edits conflict.
UPDATE clients SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
UPDATE properties SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
UPDATE rooms SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
UPDATE racks SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
UPDATE items SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
UPDATE cable_drops SET identifier = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE identifier = '';
