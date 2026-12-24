-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0030: who to call, and how to get in.
--
-- A client was only a name and a property only an address, so a technician
-- on site had nowhere to find the person to ring or the way through the
-- gate. Three things arrive here:
--
-- `contacts`: people attached to a client or to a property (the key is
-- polymorphic like photos and notes, so the cascade removes them with the
-- node — worker/db/cascade.ts). One of a node's contacts can be marked
-- preferred; the app shows a star and puts it first.
--
-- Three plain-text columns on `properties` for the things anyone may read:
-- where to park, how to get in, and when the site can be visited. They go
-- in the report and the export like the address does.
--
-- `property_access`: the codes — alarm, gate, lockbox, and a free note —
-- as one AES-256-GCM sealed JSON value per property under CREDENTIAL_KEY,
-- exactly like `item_credentials` (0018): a fresh IV per value, the
-- property id as associated data, never a plaintext in the database, and
-- the row goes with its property. `updated_by` is the account that last
-- saved it, a bare id so an account's removal does not touch the row.

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL CHECK (node_type IN ('client', 'property')),
  node_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  role TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  preferred INTEGER NOT NULL DEFAULT 0 CHECK (preferred IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_contacts_node ON contacts (node_type, node_id, sort_order);

ALTER TABLE properties ADD COLUMN parking TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN entry TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN hours TEXT NOT NULL DEFAULT '';

CREATE TABLE property_access (
  property_id TEXT PRIMARY KEY REFERENCES properties (id) ON DELETE CASCADE,
  sealed TEXT NOT NULL CHECK (length(sealed) > 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
