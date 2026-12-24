-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0105: a link end's port is unique per SIDE, and a link goes with
-- the run that carries it.
--
-- A patch panel port has two sides (shared/connections.ts `sideOf`): a run
-- from another room is punched down at the rear — a link that travels over a
-- cable drop, `drop_id` set — and a patch cord plugs into the front — a link
-- with no drop, `drop_id` null. The shared rules let one port carry one link
-- on each side, but the per-port unique indexes 0049 widened for breakout
-- positions keyed only on (device, port, position). The link a run stands for
-- names the panel as its `a` end (worker/routes/run-links.ts `runLinkInput`),
-- and the link form puts the device it is opened from on `a`
-- (src/components/forms/ConnectForm.tsx), so patching a landed panel port
-- from the panel's own page put a second (panel, port) on `a`: the rules
-- allowed it and the index refused it, and the Worker answered 500. The two
-- indexes are rebuilt here with the side folded in, `drop_id IS NULL`, so the
-- front and the rear of one port each hold one link per position and a true
-- duplicate on one side is still refused. On any device other than a panel a
-- port has one jack, which the Worker's rules keep (`usedPorts` counts every
-- link there); the index stays the backstop for the same-side case, as it
-- always was for the a-end/b-end case it cannot see either.
--
-- Folding the side in from `drop_id` means `drop_id` must not change under a
-- link, and until now it could: the key was ON DELETE SET NULL, so a run
-- removed with its room left its link standing with no run — a link that now
-- read as a front patch cord on a port whose front was already patched. With
-- side-aware uniqueness that cascade would collide and refuse the room's
-- delete. A link over a run IS the run's cable (worker/routes/run-links.ts:
-- the link is "removed with the run", which the run's own delete already does
-- through `forgetRunLink`), so the key becomes ON DELETE CASCADE: a run that
-- goes with its room takes its link, and the recycle bin, which walks every
-- cascading key, keeps that link with the room and puts it back on restore.
--
-- SQLite cannot change a foreign key's action in place, so the table is
-- rebuilt, the way 0080 rebuilt it. That is safe here and nowhere else:
-- `connections` is referenced by no other table (checked again now), so
-- dropping it runs no ON DELETE action — the rule scripts/migrations.test.ts
-- enforces. Every column, every row, and every other index comes across
-- unchanged. No existing row can break the new indexes: they only relax the
-- old ones.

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
  drop_id TEXT REFERENCES cable_drops (id) ON DELETE CASCADE,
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
-- One link per (device, port, position) on each side: `drop_id IS NULL` is
-- the front (a patch cord), not null the rear (a run).
CREATE UNIQUE INDEX idx_connections_a_port
  ON connections (a_item_id, a_port, COALESCE(a_position, 0), drop_id IS NULL)
  WHERE a_port IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_b_port
  ON connections (b_item_id, b_port, COALESCE(b_position, 0), drop_id IS NULL)
  WHERE b_port IS NOT NULL;
