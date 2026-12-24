-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0004: links between devices. A connection joins two items of
-- one client, each end optionally on a numbered port (switches and patch
-- panels), over copper cable or fiber (optionally the cable drop that
-- carries it between rooms), a mesh (wireless) hop, or a VPN between
-- gateways at two locations. Cable and fiber links record how they are
-- terminated (RJ45 or keystone; LC or SC) and fiber links their mode.
-- Ports and drops are consumed: the Worker refuses a port or drop already
-- used by another link, and the partial unique indexes back that up for
-- the common single-side cases.

-- A cable drop may land on a specific port of the patch panel or switch it
-- starts from; that port is then taken until the drop is removed.
ALTER TABLE cable_drops ADD COLUMN from_port INTEGER CHECK (from_port IS NULL OR from_port > 0);

CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  a_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  a_port INTEGER CHECK (a_port IS NULL OR a_port > 0),
  b_item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  b_port INTEGER CHECK (b_port IS NULL OR b_port > 0),
  medium TEXT NOT NULL CHECK (medium IN ('cable', 'fiber', 'mesh', 'vpn')),
  fiber_mode TEXT CHECK (fiber_mode IS NULL OR fiber_mode IN ('single_mode', 'multi_mode')),
  termination TEXT CHECK (termination IS NULL OR termination IN ('rj45', 'keystone', 'lc', 'sc')),
  drop_id TEXT REFERENCES cable_drops (id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (a_item_id <> b_item_id)
);

CREATE INDEX idx_connections_client ON connections (client_id);
CREATE INDEX idx_connections_a ON connections (a_item_id);
CREATE INDEX idx_connections_b ON connections (b_item_id);
CREATE UNIQUE INDEX idx_connections_drop ON connections (drop_id) WHERE drop_id IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_a_port ON connections (a_item_id, a_port) WHERE a_port IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_b_port ON connections (b_item_id, b_port) WHERE b_port IS NOT NULL;
