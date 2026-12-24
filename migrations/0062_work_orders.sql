-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0062: work orders on a property.
--
-- A planned change — pull these runs, fit these devices, walk this
-- checklist — as one record with a state, a date, whoever is doing it, and
-- the lines it is made of. A work order belongs to one property and goes
-- with it (ON DELETE CASCADE). Its maker is kept as the account id for
-- joins plus the username and display name copied at the time, so the row
-- still reads once the account is gone. `completed_at` is set when the
-- order is completed from the app, which also marks every line done and
-- installs the planned devices it lists.
--
-- A line names exactly one subject — a device, a cable run, or a checklist
-- — through its own foreign key, so the database keeps the reference whole
-- and takes the line with the subject; the CHECK refuses a line with none
-- or several. A subject appears once per order.

CREATE TABLE work_orders (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'in_progress', 'done', 'cancelled')),
  -- The day the work is planned for, as YYYY-MM-DD, or none.
  scheduled_on TEXT CHECK (scheduled_on IS NULL OR length(scheduled_on) = 10),
  assignee TEXT NOT NULL DEFAULT '' CHECK (length(assignee) <= 120),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_work_orders_property ON work_orders (property_id, created_at);

CREATE TABLE work_order_lines (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  item_id TEXT REFERENCES items (id) ON DELETE CASCADE,
  drop_id TEXT REFERENCES cable_drops (id) ON DELETE CASCADE,
  checklist_id TEXT REFERENCES checklists (id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at TEXT NOT NULL,
  CHECK ((item_id IS NOT NULL) + (drop_id IS NOT NULL) + (checklist_id IS NOT NULL) = 1)
);

CREATE INDEX idx_work_order_lines_position ON work_order_lines (work_order_id, position);
CREATE UNIQUE INDEX idx_work_order_lines_item ON work_order_lines (work_order_id, item_id) WHERE item_id IS NOT NULL;
CREATE UNIQUE INDEX idx_work_order_lines_drop ON work_order_lines (work_order_id, drop_id) WHERE drop_id IS NOT NULL;
CREATE UNIQUE INDEX idx_work_order_lines_checklist ON work_order_lines (work_order_id, checklist_id) WHERE checklist_id IS NOT NULL;
