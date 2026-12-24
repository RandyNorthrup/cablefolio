-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0100: switch stacks.
--
-- A stack is an ordered set of switches that act as one (NetBox's virtual
-- chassis): a Cisco StackWise, a Juniper Virtual Chassis, an Aruba VSF.
-- Each member has a position in the stack and one of them is the master.
--
-- The typed relationships of migration 0053 were considered first: a
-- `part_of` link could say a switch belongs to something, but a relationship
-- has no order, no role, and its kind vocabulary is held by a CHECK a new
-- kind could only change by rebuilding the table. So a stack is a small table
-- of its own, in the shape of port_groups (migration 0048): it belongs to a
-- client and cascades away with it, and each member row cascades away with
-- its switch, so the recycle bin's foreign-key walk keeps and restores a
-- member with the switch it was.
--
-- One switch is in one stack (unique item_id) and a position is held once in
-- a stack (unique stack_id, position). "Exactly one master" is a rule over
-- the whole member set, written in one batch, so the route holds it
-- (shared/switch-stacks.ts) rather than a partial index the bin's
-- restore-time uniqueness check would read as a plain one.
--
-- Purely additive: two new tables and their indexes, nothing dropped.
-- scripts/migrations.test.ts proves the checks and the cascades;
-- test/health.test.ts lists the tables.

CREATE TABLE switch_stacks (
  id TEXT PRIMARY KEY,
  -- The client the stack belongs to; removing it takes the stack with it.
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- 1..STACK_NAME_MAX_LENGTH: what the site calls it ("Core stack").
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_switch_stacks_client ON switch_stacks (client_id);

CREATE TABLE switch_stack_members (
  -- The stack, and the switch in it; either going takes the row.
  stack_id TEXT NOT NULL REFERENCES switch_stacks (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  -- 1..STACK_MAX_MEMBERS: the member's number in the stack.
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 16),
  -- 1 for the member that runs the stack; the route keeps exactly one.
  is_master INTEGER NOT NULL DEFAULT 0 CHECK (is_master IN (0, 1)),
  PRIMARY KEY (stack_id, item_id)
);
-- A switch is in one stack at most.
CREATE UNIQUE INDEX idx_switch_stack_members_item ON switch_stack_members (item_id);
-- A position is held once in a stack.
CREATE UNIQUE INDEX idx_switch_stack_members_position ON switch_stack_members (stack_id, position);
