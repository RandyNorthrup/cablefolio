-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0082: zones as a record kind, and short-ID prefixes for the
-- security and life-safety device types.
--
-- A zone is the named area a reader, a strike, a horn, a keypad, or a sensor
-- belongs to — "Front of house", "Loop 2" — and it is a thing of the client
-- that is not a device, which is exactly what `records` already holds. It
-- joins the kind vocabulary rather than getting a table of its own; the
-- expiry a record carries has been optional since 0052, so a zone simply has
-- none. `records` is referenced by no other table (it was rebuilt this same
-- way in 0052), so dropping it here runs no ON DELETE action, which is the
-- rule scripts/migrations.test.ts enforces.
--
-- The six device types come with their prefixes, for the reason 0081 records:
-- the allocator trigger from 0051 reads a type's prefix out of the stored
-- naming scheme and `items.identifier` is NOT NULL, so a type the map does
-- not name cannot be saved at all. `json_patch(defaults, prefixes)` keeps an
-- override someone typed on the naming page.

CREATE TABLE records_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('ssl_certificate', 'domain', 'licence', 'contract', 'warranty', 'zone', 'other')
  ),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  identifier TEXT NOT NULL DEFAULT '' CHECK (length(identifier) <= 200),
  expires_on TEXT NOT NULL CHECK (expires_on = '' OR length(expires_on) = 10),
  renewal_notes TEXT NOT NULL DEFAULT '' CHECK (length(renewal_notes) <= 2000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  property_id TEXT REFERENCES properties(id) ON DELETE CASCADE,
  custom_type_id TEXT REFERENCES custom_types(id) ON DELETE RESTRICT,
  custom_values TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_values))
);

INSERT INTO records_new (
  id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at,
  property_id, custom_type_id, custom_values
)
SELECT
  id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at,
  property_id, custom_type_id, custom_values
FROM records;

DROP TABLE records;
ALTER TABLE records_new RENAME TO records;

CREATE INDEX idx_records_client ON records(client_id, expires_on);
CREATE INDEX idx_records_expiry ON records(expires_on);
CREATE INDEX idx_records_property ON records(property_id);
CREATE INDEX idx_records_custom_type ON records(custom_type_id);

UPDATE naming_schemes
SET
  prefixes = json_patch(
    json('{
      "access_control_panel": "ACP",
      "reader": "RDR",
      "door_strike": "STK",
      "intrusion_panel": "IDS",
      "fire_panel": "FACP",
      "horn_strobe": "HS"
    }'),
    prefixes
  ),
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'account';
