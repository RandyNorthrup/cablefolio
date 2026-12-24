-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0080: AV and control link media.
--
-- `connections.medium` has carried a CHECK naming the four network media
-- since 0004. An AV install is wired with seven more — HDMI, SDI, analogue
-- audio, speaker wire, RS-232, IR, and relay — and SQLite cannot widen a
-- CHECK in place, so the table is rebuilt with the longer list. The
-- vocabulary stays in two places on purpose: shared/schemas/connection.ts is
-- the registry every read and write is validated against, and this CHECK is
-- the database's own last word, the way 0045 repeats the cable type and
-- color vocabularies.
--
-- The rebuild is safe here and nowhere else: `connections` is referenced by
-- no other table (verified at 0045 and again now), so dropping it runs no
-- ON DELETE action — which is the whole of the rule scripts/migrations.test.ts
-- enforces, after migration 0016 rebuilt `items` and took production's one
-- connection row with it. Every column, every row, and every index comes
-- across; the new table is the old one with a longer CHECK.

CREATE TABLE connections_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  a_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  a_port INTEGER CHECK (a_port IS NULL OR a_port > 0),
  b_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  b_port INTEGER CHECK (b_port IS NULL OR b_port > 0),
  medium TEXT NOT NULL CHECK (
    medium IN (
      'cable', 'fiber', 'mesh', 'vpn',
      'hdmi', 'sdi', 'audio', 'speaker', 'rs232', 'ir', 'relay'
    )
  ),
  fiber_mode TEXT CHECK (fiber_mode IS NULL OR fiber_mode IN ('single_mode', 'multi_mode')),
  termination TEXT CHECK (termination IS NULL OR termination IN ('rj45', 'keystone', 'lc', 'sc')),
  drop_id TEXT REFERENCES cable_drops (id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  cable_type TEXT CHECK (
    cable_type IS NULL OR cable_type IN (
      'cat5e', 'cat6', 'cat6a', 'cat7',
      'fiber_om3', 'fiber_om4', 'fiber_os2',
      'coax_rg6', 'speaker_16_2', 'speaker_14_2', 'hdmi', 'other'
    )
  ),
  color TEXT CHECK (
    color IS NULL OR color IN ('blue', 'green', 'orange', 'red', 'purple', 'yellow', 'pink', 'gray')
  ),
  length_value REAL CHECK (length_value IS NULL OR length_value >= 0),
  length_unit TEXT NOT NULL DEFAULT 'ft' CHECK (length_unit IN ('ft', 'm')),
  link_status TEXT NOT NULL DEFAULT 'connected'
    CHECK (link_status IN ('planned', 'connected', 'decommissioning')),
  tested_on TEXT,
  test_result TEXT NOT NULL DEFAULT '' CHECK (test_result IN ('', 'pass', 'fail', 'marginal')),
  a_position INTEGER CHECK (a_position IS NULL OR a_position > 0),
  b_position INTEGER CHECK (b_position IS NULL OR b_position > 0),
  CHECK (a_item_id <> b_item_id)
);

INSERT INTO connections_new (
  id, client_id, a_item_id, a_port, b_item_id, b_port, medium, fiber_mode, termination,
  drop_id, notes, created_at, updated_at, label, cable_type, color, length_value, length_unit,
  link_status, tested_on, test_result, a_position, b_position
)
SELECT
  id, client_id, a_item_id, a_port, b_item_id, b_port, medium, fiber_mode, termination,
  drop_id, notes, created_at, updated_at, label, cable_type, color, length_value, length_unit,
  link_status, tested_on, test_result, a_position, b_position
FROM connections;

DROP TABLE connections;
ALTER TABLE connections_new RENAME TO connections;

CREATE INDEX idx_connections_client ON connections (client_id);
CREATE INDEX idx_connections_a ON connections (a_item_id);
CREATE INDEX idx_connections_b ON connections (b_item_id);
CREATE UNIQUE INDEX idx_connections_drop ON connections (drop_id) WHERE drop_id IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_a_port
  ON connections (a_item_id, a_port, COALESCE(a_position, 0))
  WHERE a_port IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_b_port
  ON connections (b_item_id, b_port, COALESCE(b_position, 0))
  WHERE b_port IS NOT NULL;
