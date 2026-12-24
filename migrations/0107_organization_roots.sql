-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0107: an organization on every root.
--
-- Every row belongs to exactly one organization, through the shortest path. The
-- client-rooted tables reach it through `clients`; the tables that hang off no
-- client get the column themselves: the account-wide settings and libraries
-- (device presets, custom types, checklist templates, stock places, webhooks),
-- the security machinery (the audit log, API tokens, the replay records, the
-- quota rows of `login_attempts`), and the two logs whose rows outlive their
-- client (`changes`, which records a client's deletion after its row is gone,
-- and `recycle_bin`, which holds a deleted client until it is restored or
-- purged — neither can reach an organization through a client that is no longer
-- there).
--
-- Each column is added as `organization_id TEXT REFERENCES organizations(id)`
-- (SQLite gives a referencing column added later a NULL default), filled with
-- the default organization (0106) — the only one there is, so every existing
-- row is its — and held by triggers, the pattern 0063 uses: a row cannot be
-- written without its organization, and a row never moves to another one. A
-- property cannot move to another organization's client either, and a device or
-- a record cannot point at another organization's stock place or type. The
-- audit log alone keeps NULL for an event that belongs to no organization (a
-- sign-in under a username nobody has, a token nobody issued); `login_attempts`
-- needs one only on a quota row, since the sign-in and share throttles count
-- per address and per username, not per tenant.
--
-- Uniqueness becomes per organization: preset names, checklist template keys
-- and names, and the clients' short IDs (siblings under one organization, not
-- under the whole installation: the `node_identifiers` view files a client
-- under `organization:<id>` instead of `root`). Custom type names get a
-- per-organization unique index too, but the inline UNIQUE of 0052 cannot be
-- dropped without rebuilding `custom_types`, which `records` references (the
-- rule in scripts/migrations.test.ts), so a type name stays unique across the
-- installation until that rule has an approved rebuild path — a recorded limit.
--
-- The naming scheme and the report settings were single rows keyed 'account'
-- (0051, 0064). Each becomes a table keyed by organization
-- (`organization_naming`, `organization_report_settings`), the 'account' row
-- copied into the default organization's, and the old tables dropped (nothing
-- references them by foreign key). The 24 short-ID triggers read the scheme of
-- the organization their row belongs to; they are dropped and created again
-- around the view, unchanged but for that and the client's namespace.

-- Clients -------------------------------------------------------------------

ALTER TABLE clients ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE clients SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_clients_organization ON clients (organization_id, name);

CREATE TRIGGER trg_clients_organization_insert
BEFORE INSERT ON clients
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a client belongs to an organization');
END;

CREATE TRIGGER trg_clients_organization_update
BEFORE UPDATE OF organization_id ON clients
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a client belongs to an organization');
END;

CREATE TRIGGER trg_properties_stay_in_organization
BEFORE UPDATE OF client_id ON properties
FOR EACH ROW
WHEN (SELECT organization_id FROM clients WHERE id = NEW.client_id)
  IS NOT (SELECT organization_id FROM clients WHERE id = OLD.client_id)
BEGIN
  SELECT RAISE(ABORT, 'a property stays in its organization');
END;

-- A membership's client scope is one of its own organization's clients.
CREATE TRIGGER trg_memberships_scope_in_organization_insert
BEFORE INSERT ON memberships
FOR EACH ROW
WHEN NEW.client_scope IS NOT NULL
  AND (SELECT organization_id FROM clients WHERE id = NEW.client_scope) IS NOT NEW.organization_id
BEGIN
  SELECT RAISE(ABORT, 'an account is limited to a client of its organization');
END;

CREATE TRIGGER trg_memberships_scope_in_organization_update
BEFORE UPDATE OF client_scope, organization_id ON memberships
FOR EACH ROW
WHEN NEW.client_scope IS NOT NULL
  AND (SELECT organization_id FROM clients WHERE id = NEW.client_scope) IS NOT NEW.organization_id
BEGIN
  SELECT RAISE(ABORT, 'an account is limited to a client of its organization');
END;

-- The naming scheme, per organization ------------------------------------------

CREATE TABLE organization_naming (
  organization_id TEXT PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  -- What sits between the prefix and the number ('' → SW01, '-' → SW-01).
  separator TEXT NOT NULL DEFAULT '',
  -- Digits the number is padded to (SW01 is two).
  pad INTEGER NOT NULL DEFAULT 2 CHECK (pad BETWEEN 1 AND 6),
  -- Enforce uppercase IDs when enabled; path-safe characters always apply.
  enforced INTEGER NOT NULL DEFAULT 1 CHECK (enforced IN (0, 1)),
  -- Fully resolved per-type prefixes, keyed by node kind or device type.
  prefixes TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(prefixes)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO organization_naming (organization_id, separator, pad, enforced, prefixes, created_at, updated_at)
SELECT '00000000-0000-4000-8000-000000000001', separator, pad, enforced, prefixes, created_at, updated_at
FROM naming_schemes WHERE id = 'account';

-- The short-ID triggers, dropped and made again around the view.
DROP TRIGGER clients_identifier_check_insert;
DROP TRIGGER clients_identifier_check_update;
DROP TRIGGER clients_identifier_generate_insert;
DROP TRIGGER clients_identifier_generate_update;
DROP TRIGGER properties_identifier_check_insert;
DROP TRIGGER properties_identifier_check_update;
DROP TRIGGER properties_identifier_generate_insert;
DROP TRIGGER properties_identifier_generate_update;
DROP TRIGGER rooms_identifier_check_insert;
DROP TRIGGER rooms_identifier_check_update;
DROP TRIGGER rooms_identifier_generate_insert;
DROP TRIGGER rooms_identifier_generate_update;
DROP TRIGGER racks_identifier_check_insert;
DROP TRIGGER racks_identifier_check_update;
DROP TRIGGER racks_identifier_generate_insert;
DROP TRIGGER racks_identifier_generate_update;
DROP TRIGGER items_identifier_check_insert;
DROP TRIGGER items_identifier_check_update;
DROP TRIGGER items_identifier_generate_insert;
DROP TRIGGER items_identifier_generate_update;
DROP TRIGGER cable_drops_identifier_check_insert;
DROP TRIGGER cable_drops_identifier_check_update;
DROP TRIGGER cable_drops_identifier_generate_insert;
DROP TRIGGER cable_drops_identifier_generate_update;

DROP VIEW node_identifiers;

DROP TABLE naming_schemes;

-- As 0051's, but a client's siblings are its organization's clients. workerd
-- limits each compound SELECT to five terms; two groups keep this view within
-- that limit.
CREATE VIEW node_identifiers AS
SELECT * FROM (
SELECT 'client' AS node_type, id, 'organization:' || organization_id AS parent, 'client' AS naming_type, identifier FROM clients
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
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = NEW.organization_id) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('organization:' || NEW.organization_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'client' OR id <> NEW.id)
  );
END;

CREATE TRIGGER clients_identifier_check_update BEFORE UPDATE OF identifier ON clients
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = NEW.organization_id) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('organization:' || NEW.organization_id)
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
      FROM node_identifiers WHERE parent = ('organization:' || NEW.organization_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'client') || separator AS base, pad
      FROM organization_naming WHERE organization_id = NEW.organization_id)
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER clients_identifier_generate_update AFTER UPDATE OF identifier ON clients
WHEN NEW.identifier = ''
BEGIN
  UPDATE clients SET identifier = (
    SELECT base || printf('%0*d', pad, 1 + coalesce((
      SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
      FROM node_identifiers WHERE parent = ('organization:' || NEW.organization_id)
        AND substr(upper(identifier), 1, length(base)) = base
        AND substr(identifier, length(base) + 1) <> ''
        AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
    ), 0))
    FROM (SELECT json_extract(prefixes, '$.' || 'client') || separator AS base, pad
      FROM organization_naming WHERE organization_id = NEW.organization_id)
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER properties_identifier_check_insert BEFORE INSERT ON properties
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT organization_id FROM clients WHERE id = NEW.client_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('client:' || NEW.client_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'property' OR id <> NEW.id)
  );
END;

CREATE TRIGGER properties_identifier_check_update BEFORE UPDATE OF identifier, client_id ON properties
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT organization_id FROM clients WHERE id = NEW.client_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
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
      FROM organization_naming WHERE organization_id = (SELECT organization_id FROM clients WHERE id = NEW.client_id))
  ) WHERE id = NEW.id;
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
      FROM organization_naming WHERE organization_id = (SELECT organization_id FROM clients WHERE id = NEW.client_id))
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER rooms_identifier_check_insert BEFORE INSERT ON rooms
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.parent_room_id IS NULL THEN 'property:' || NEW.property_id ELSE 'room:' || NEW.parent_room_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'room' OR id <> NEW.id)
  );
END;

CREATE TRIGGER rooms_identifier_check_update BEFORE UPDATE OF identifier, property_id, parent_room_id ON rooms
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id))
  ) WHERE id = NEW.id;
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id))
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER racks_identifier_check_insert BEFORE INSERT ON racks
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'rack' OR id <> NEW.id)
  );
END;

CREATE TRIGGER racks_identifier_check_update BEFORE UPDATE OF identifier, room_id ON racks
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id))
  ) WHERE id = NEW.id;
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id))
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER items_identifier_check_insert BEFORE INSERT ON items
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = (CASE WHEN NEW.port_parent_item_id IS NOT NULL THEN 'port:' || NEW.port_parent_item_id || ':' || NEW.port_parent_port WHEN NEW.parent_item_id IS NOT NULL THEN 'item:' || NEW.parent_item_id WHEN NEW.rack_id IS NOT NULL THEN 'rack:' || NEW.rack_id WHEN NEW.room_id IS NOT NULL THEN 'room:' || NEW.room_id ELSE 'property:' || NEW.property_id END)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'item' OR id <> NEW.id)
  );
END;

CREATE TRIGGER items_identifier_check_update BEFORE UPDATE OF identifier, property_id, room_id, rack_id, parent_item_id, port_parent_item_id, port_parent_port ON items
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id))
  ) WHERE id = NEW.id;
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id))
  ) WHERE id = NEW.id;
END;

CREATE TRIGGER cable_drops_identifier_check_insert BEFORE INSERT ON cable_drops
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_TAKEN') WHERE EXISTS (
    SELECT 1 FROM node_identifiers WHERE parent = ('room:' || NEW.room_id)
      AND identifier = NEW.identifier COLLATE NOCASE
      AND (node_type <> 'drop' OR id <> NEW.id)
  );
END;

CREATE TRIGGER cable_drops_identifier_check_update BEFORE UPDATE OF identifier, room_id ON cable_drops
WHEN NEW.identifier <> ''
BEGIN
  SELECT RAISE(ABORT, 'PM_IDENTIFIER_FORMAT') WHERE length(NEW.identifier) > 40
    OR NEW.identifier GLOB '*[^A-Za-z0-9_-]*'
    OR ((SELECT enforced FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id)) = 1 AND NEW.identifier <> upper(NEW.identifier));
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id))
  ) WHERE id = NEW.id;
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
      FROM organization_naming WHERE organization_id = (SELECT c.organization_id FROM rooms r JOIN properties p ON p.id = r.property_id JOIN clients c ON c.id = p.client_id WHERE r.id = NEW.room_id))
  ) WHERE id = NEW.id;
END;

-- The report settings, per organization ----------------------------------------

CREATE TABLE organization_report_settings (
  organization_id TEXT PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  cover TEXT NOT NULL DEFAULT '' CHECK (length(cover) <= 500),
  footer TEXT NOT NULL DEFAULT '' CHECK (length(footer) <= 300),
  logo_key TEXT,
  logo_updated_at TEXT,
  sections TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sections)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO organization_report_settings
  (organization_id, company, cover, footer, logo_key, logo_updated_at, sections, created_at, updated_at)
SELECT '00000000-0000-4000-8000-000000000001', company, cover, footer, logo_key, logo_updated_at, sections,
  created_at, updated_at
FROM report_settings WHERE id = 'account';

DROP TABLE report_settings;

-- Device presets ------------------------------------------------------------

ALTER TABLE item_presets ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE item_presets SET organization_id = '00000000-0000-4000-8000-000000000001';

DROP INDEX idx_item_presets_name;
CREATE UNIQUE INDEX idx_item_presets_name ON item_presets (organization_id, lower(name));

CREATE TRIGGER trg_item_presets_organization_insert
BEFORE INSERT ON item_presets
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a preset belongs to an organization');
END;

CREATE TRIGGER trg_item_presets_organization_update
BEFORE UPDATE OF organization_id ON item_presets
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a preset belongs to an organization');
END;

-- Custom types ----------------------------------------------------------------

ALTER TABLE custom_types ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE custom_types SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE UNIQUE INDEX idx_custom_types_organization_name ON custom_types (organization_id, lower(name));

CREATE TRIGGER trg_custom_types_organization_insert
BEFORE INSERT ON custom_types
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a custom type belongs to an organization');
END;

CREATE TRIGGER trg_custom_types_organization_update
BEFORE UPDATE OF organization_id ON custom_types
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a custom type belongs to an organization');
END;

CREATE TRIGGER trg_records_type_in_organization_insert
BEFORE INSERT ON records
FOR EACH ROW
WHEN NEW.custom_type_id IS NOT NULL
  AND (SELECT organization_id FROM custom_types WHERE id = NEW.custom_type_id)
    IS NOT (SELECT organization_id FROM clients WHERE id = NEW.client_id)
BEGIN
  SELECT RAISE(ABORT, 'a record takes a type of its own organization');
END;

CREATE TRIGGER trg_records_type_in_organization_update
BEFORE UPDATE OF custom_type_id, client_id ON records
FOR EACH ROW
WHEN NEW.custom_type_id IS NOT NULL
  AND (SELECT organization_id FROM custom_types WHERE id = NEW.custom_type_id)
    IS NOT (SELECT organization_id FROM clients WHERE id = NEW.client_id)
BEGIN
  SELECT RAISE(ABORT, 'a record takes a type of its own organization');
END;

-- Checklist templates ---------------------------------------------------------

ALTER TABLE checklist_templates ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE checklist_templates SET organization_id = '00000000-0000-4000-8000-000000000001';

DROP INDEX idx_checklist_templates_key;
DROP INDEX idx_checklist_templates_name;
DROP INDEX idx_checklist_templates_order;
CREATE UNIQUE INDEX idx_checklist_templates_key ON checklist_templates (organization_id, key) WHERE key <> '';
CREATE UNIQUE INDEX idx_checklist_templates_name ON checklist_templates (organization_id, name COLLATE NOCASE);
CREATE INDEX idx_checklist_templates_order ON checklist_templates (organization_id, sort_order, name);

CREATE TRIGGER trg_checklist_templates_organization_insert
BEFORE INSERT ON checklist_templates
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a checklist template belongs to an organization');
END;

CREATE TRIGGER trg_checklist_templates_organization_update
BEFORE UPDATE OF organization_id ON checklist_templates
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a checklist template belongs to an organization');
END;

-- Stock places ----------------------------------------------------------------

ALTER TABLE stock_places ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE stock_places SET organization_id = '00000000-0000-4000-8000-000000000001';

DROP INDEX idx_stock_places_order;
CREATE INDEX idx_stock_places_order ON stock_places (organization_id, sort_order, name);

CREATE TRIGGER trg_stock_places_organization_insert
BEFORE INSERT ON stock_places
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a stock place belongs to an organization');
END;

CREATE TRIGGER trg_stock_places_organization_update
BEFORE UPDATE OF organization_id ON stock_places
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a stock place belongs to an organization');
END;

CREATE TRIGGER trg_items_stock_place_in_organization_insert
BEFORE INSERT ON items
FOR EACH ROW
WHEN NEW.stock_place_id IS NOT NULL
  AND (SELECT organization_id FROM stock_places WHERE id = NEW.stock_place_id)
    IS NOT (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)
BEGIN
  SELECT RAISE(ABORT, 'a device is kept at a stock place of its own organization');
END;

CREATE TRIGGER trg_items_stock_place_in_organization_update
BEFORE UPDATE OF stock_place_id, property_id ON items
FOR EACH ROW
WHEN NEW.stock_place_id IS NOT NULL
  AND (SELECT organization_id FROM stock_places WHERE id = NEW.stock_place_id)
    IS NOT (SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = NEW.property_id)
BEGIN
  SELECT RAISE(ABORT, 'a device is kept at a stock place of its own organization');
END;

-- Webhooks (their deliveries reach the organization through the webhook) ------

ALTER TABLE webhooks ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE webhooks SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_webhooks_organization ON webhooks (organization_id, created_at);

CREATE TRIGGER trg_webhooks_organization_insert
BEFORE INSERT ON webhooks
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a webhook belongs to an organization');
END;

CREATE TRIGGER trg_webhooks_organization_update
BEFORE UPDATE OF organization_id ON webhooks
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a webhook belongs to an organization');
END;

-- The audit log: NULL only for an event no organization can be named for ----

ALTER TABLE audit_events ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE audit_events SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_audit_events_organization ON audit_events (organization_id, at);

CREATE TRIGGER trg_audit_events_organization_update
BEFORE UPDATE OF organization_id ON audit_events
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'an audit event stays with its organization');
END;

-- API tokens: a token acts in the organization it was made in ---------------

ALTER TABLE api_tokens ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE api_tokens SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_api_tokens_organization ON api_tokens (organization_id, user_id, created_at);

CREATE TRIGGER trg_api_tokens_organization_insert
BEFORE INSERT ON api_tokens
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM memberships WHERE organization_id = NEW.organization_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'a token acts in an organization its account belongs to');
END;

CREATE TRIGGER trg_api_tokens_organization_update
BEFORE UPDATE OF organization_id, user_id ON api_tokens
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.user_id IS NOT OLD.user_id
BEGIN
  SELECT RAISE(ABORT, 'a token acts in an organization its account belongs to');
END;

-- Replay records: a reply is replayed only in the organization it was made in -

ALTER TABLE idempotency_keys ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE idempotency_keys SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE TRIGGER trg_idempotency_keys_organization_insert
BEFORE INSERT ON idempotency_keys
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a replay record belongs to an organization');
END;

CREATE TRIGGER trg_idempotency_keys_organization_update
BEFORE UPDATE OF organization_id ON idempotency_keys
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a replay record belongs to an organization');
END;

-- Quota rows count per organization as well as per account ------------------

ALTER TABLE login_attempts ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE login_attempts SET organization_id = '00000000-0000-4000-8000-000000000001'
WHERE kind NOT IN ('login', 'reset_request', 'reset', 'token', 'share_view', 'share_reject');

CREATE INDEX idx_login_attempts_organization ON login_attempts (organization_id, kind, attempted_at)
  WHERE organization_id IS NOT NULL;

-- The sign-in and share throttles count per address and username; every other
-- kind is a quota, and a quota is counted against an organization.
CREATE TRIGGER trg_login_attempts_quota_organization
BEFORE INSERT ON login_attempts
FOR EACH ROW
WHEN NEW.organization_id IS NULL
  AND NEW.kind NOT IN ('login', 'reset_request', 'reset', 'token', 'share_view', 'share_reject')
BEGIN
  SELECT RAISE(ABORT, 'a quota row belongs to an organization');
END;

-- The change log --------------------------------------------------------------

ALTER TABLE changes ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE changes SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_changes_organization ON changes (organization_id, at);

CREATE TRIGGER trg_changes_organization_insert
BEFORE INSERT ON changes
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a change belongs to an organization');
END;

CREATE TRIGGER trg_changes_organization_update
BEFORE UPDATE OF organization_id ON changes
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a change belongs to an organization');
END;

-- The recycle bin -------------------------------------------------------------

ALTER TABLE recycle_bin ADD COLUMN organization_id TEXT REFERENCES organizations (id);

UPDATE recycle_bin SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE INDEX idx_recycle_bin_organization ON recycle_bin (organization_id, deleted_at);

CREATE TRIGGER trg_recycle_bin_organization_insert
BEFORE INSERT ON recycle_bin
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a recycle bin entry belongs to an organization');
END;

CREATE TRIGGER trg_recycle_bin_organization_update
BEFORE UPDATE OF organization_id ON recycle_bin
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a recycle bin entry belongs to an organization');
END;
