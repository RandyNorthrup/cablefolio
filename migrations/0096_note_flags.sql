-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0096: a note can be a pinned flag.
--
-- "Gate code changed", "Do not power-cycle the NVR": the thing a technician
-- must read on arrival was a line somewhere in a node's notes log. A note
-- now carries a level (info, warning, danger) and a pin. A pinned note is a
-- banner at the top of its node's page and of every page below it, prints
-- at the top of its node's report section, and an open danger flag is a
-- "Needs attention" row. The body is still never edited; the level and the
-- pin are, each change a field-level history row.
--
-- Both columns have constant defaults, so SQLite adds them in place without
-- a rebuild, and every note written before this reads as an unpinned info
-- note — exactly what it was.

ALTER TABLE notes ADD COLUMN level TEXT NOT NULL DEFAULT 'info'
  CHECK (level IN ('info', 'warning', 'danger'));
ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));

-- Every page asks for the pinned notes on its own path; the pinned set is a
-- handful of rows in a large table, so the index holds those alone.
CREATE INDEX idx_notes_pinned ON notes (node_id) WHERE pinned = 1;
