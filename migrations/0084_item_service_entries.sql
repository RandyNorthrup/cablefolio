-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0084: service history per device.
--
-- What has been done to a device and what is wrong with it: a visit, an
-- inspection, a repair, or a deficiency somebody found. Each entry names the
-- day it happened, who did it, and what was found, and carries a state —
-- open or closed — so the deficiencies still outstanding can be counted. A
-- deficiency is the one that matters: it is what the property's "Needs
-- attention" list grows a row for while it is open.
--
-- The entry belongs to one device and goes with it (ON DELETE CASCADE), so
-- nothing here joins the cascade in worker/db/cascade.ts: the foreign key is
-- the whole of it. `user_id` is the account that wrote it, kept for joins,
-- with the username and display name copied at the time so the row still
-- reads once the account is gone — the shape `work_orders` uses (0062).
--
-- `occurred_on` is the day of the work, not the day it was typed: a visit is
-- often written up afterwards. It is a whole date or nothing.

CREATE TABLE item_service_entries (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('service', 'inspection', 'deficiency', 'repair')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  -- The day the work was done or the fault found, as YYYY-MM-DD, or none.
  occurred_on TEXT CHECK (occurred_on IS NULL OR length(occurred_on) = 10),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 200),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  -- Who did the work, as written: a technician who has no account here still
  -- has a name on the visit.
  technician TEXT NOT NULL DEFAULT '' CHECK (length(technician) <= 120),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_item_service_item ON item_service_entries (item_id, occurred_on, created_at);
-- The open deficiencies, which the attention list counts across the estate.
CREATE INDEX idx_item_service_open ON item_service_entries (kind, status)
  WHERE kind = 'deficiency' AND status = 'open';
