-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Definitions are immutable field contracts. Archive hides a definition from
-- new records while keeping existing values readable and editable.
CREATE TABLE custom_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  target TEXT NOT NULL CHECK (target IN ('item', 'record')),
  fields TEXT NOT NULL CHECK (json_valid(fields)),
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- SQLite cannot alter the existing expiry CHECK in place. No table references
-- records at this migration: copy every existing column unchanged, then replace
-- that leaf table so records without an expiry can use an empty date.
CREATE TABLE records_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ssl_certificate', 'domain', 'licence', 'contract', 'warranty', 'other')),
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
INSERT INTO records_new (id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at)
SELECT id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at FROM records;
DROP TABLE records;
ALTER TABLE records_new RENAME TO records;
CREATE INDEX idx_records_client ON records(client_id, expires_on);
CREATE INDEX idx_records_expiry ON records(expires_on);
CREATE INDEX idx_records_property ON records(property_id);
CREATE INDEX idx_records_custom_type ON records(custom_type_id);
