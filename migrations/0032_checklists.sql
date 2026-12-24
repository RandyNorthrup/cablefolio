-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0032: checklists and procedures on a property.
--
-- A site visit follows a list of steps — commissioning, handover, the
-- annual service — and the record of who ticked which step, and when, is
-- what the client and the next technician want to see. A checklist belongs
-- to one property and goes with it (ON DELETE CASCADE, so deleting the
-- property or its client takes the lists and their steps in the same
-- statement). Its maker is kept as the account id for joins plus the
-- username and display name copied at the time, so the row still reads
-- once the account is gone; the same copies sit on each step for whoever
-- ticked it. `template` is the shared/checklists.ts key the steps were
-- copied from, or '' for a list written from scratch. `completed_at` is
-- set the moment the last step is ticked and cleared when any step is
-- unticked or a new one is added.

CREATE TABLE checklists (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- A shared/checklists.ts template key, or '' for a custom list.
  template TEXT NOT NULL DEFAULT '' CHECK (length(template) <= 40),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_checklists_property ON checklists (property_id, created_at);

CREATE TABLE checklist_items (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL REFERENCES checklists (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  done_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  done_by_username TEXT NOT NULL DEFAULT '',
  done_by_display_name TEXT NOT NULL DEFAULT '',
  done_at TEXT,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_checklist_items_position ON checklist_items (checklist_id, position);
