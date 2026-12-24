-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0048: link aggregation and mirroring, and a device that hangs off
-- another device's port.
--
-- C5 — link groups. A `port_groups` row is a bond or a mirror on one device. A
-- LAG bundles several of a switch's ports into one logical link; a mirror
-- copies the traffic of one or more source ports to the monitor port an
-- analyzer sits on. `member_ports` is a JSON array of port numbers (the bond's
-- ports, or the mirror's sources); `monitor_port` is the mirror's destination
-- and is set for a mirror and null for a LAG, which the CHECK ties to `kind`.
-- The group cascades away with its device and with its client. This extends the
-- connection/port model rather than forking it: the members are the same
-- numbered ports a link lands on, read by the same shared rules.
--
-- C10 — a child off a port. Two columns on `items`: `port_parent_item_id` is
-- the device this hangs off (an IP phone off a switch port, a PC behind that
-- phone, a module in a chassis slot), and `port_parent_port` the port there.
-- ON DELETE SET NULL, not CASCADE: removing the parent detaches the child, it
-- does not delete it — the child is a real device that outlives the port it
-- hung on. It is independent of `parent_item_id` (a shelf or drawer holder),
-- so a device placed in a room can still hang off a switch port in a rack.
--
-- Purely additive and forward-only: two ALTERs that keep every item row and
-- take the new columns null, and one new table with its indexes. Nothing is
-- dropped, so no referenced table cascades on D1 (the rule
-- scripts/migrations.test.ts enforces); test/health.test.ts lists the table.

ALTER TABLE items ADD COLUMN port_parent_item_id TEXT REFERENCES items (id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN port_parent_port INTEGER CHECK (
  port_parent_port IS NULL OR port_parent_port > 0
);
CREATE INDEX idx_items_port_parent ON items (port_parent_item_id);

CREATE TABLE port_groups (
  id TEXT PRIMARY KEY,
  -- The client the group belongs to; removing it takes every group with it.
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- The device the ports sit on; removing it takes its groups.
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('lag', 'mirror')),
  -- The group's own name ("ag0", "Mirror to IDS"); '' until one is typed.
  label TEXT NOT NULL DEFAULT '',
  -- A JSON array of port numbers: a LAG's bonded ports, or a mirror's sources.
  member_ports TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(member_ports)),
  -- A mirror's destination (monitor) port; null on a LAG.
  monitor_port INTEGER CHECK (monitor_port IS NULL OR monitor_port > 0),
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- A mirror has a monitor port, a LAG has none.
  CHECK ((kind = 'mirror') = (monitor_port IS NOT NULL))
);
CREATE INDEX idx_port_groups_item ON port_groups (item_id);
CREATE INDEX idx_port_groups_client ON port_groups (client_id);
