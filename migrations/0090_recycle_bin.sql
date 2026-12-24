-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Recycle bin and version restore.
--
-- A deleted client, property, room, rack, device, or run is kept for a
-- while as the rows the delete took away: one bin entry naming the node
-- and where it hung, and one row per table row that went with it (the
-- cascade the foreign keys performed, the notes, contacts, and floor-plan
-- pins the delete removed, and the photos and files it archived). Restore
-- puts the rows back in the order they were taken; an entry past its
-- expiry is purged. The retention is RECYCLE_BIN_RETENTION_DAYS in
-- shared/constants.ts.
--
-- An edit's history row also keeps the raw values it replaced (`before`),
-- so a field edit can be rolled back through the node's own update path.

CREATE TABLE recycle_bin (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL CHECK (node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop')),
  node_id TEXT NOT NULL,
  node_name TEXT NOT NULL,
  -- From the client down to the node, as it stood when deleted (shared/schemas/common.ts pathSchema).
  path TEXT NOT NULL CHECK (json_valid(path)),
  -- The client the node was under (its own id for a client); no foreign key, so a
  -- deleted client's own entry survives its row. Scoped accounts see only their client's.
  client_id TEXT NOT NULL,
  -- Where it hung; NULL for a client. Restore needs this row to be there.
  parent_type TEXT CHECK (parent_type IS NULL OR parent_type IN ('client', 'property', 'room', 'rack')),
  parent_id TEXT,
  parent_name TEXT NOT NULL DEFAULT '',
  deleted_at TEXT NOT NULL,
  deleted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  deleted_by_username TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  -- "3 rooms, 12 devices", as the delete's history row says it.
  summary TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL DEFAULT 0,
  CHECK ((parent_type IS NULL) = (parent_id IS NULL))
);
CREATE INDEX idx_recycle_bin_client ON recycle_bin (client_id, deleted_at);
CREATE INDEX idx_recycle_bin_expires ON recycle_bin (expires_at);
CREATE INDEX idx_recycle_bin_node ON recycle_bin (node_id);

CREATE TABLE recycle_bin_rows (
  bin_id TEXT NOT NULL REFERENCES recycle_bin (id) ON DELETE CASCADE,
  -- The order the rows were taken in: parents before children, so restore inserts in it.
  position INTEGER NOT NULL,
  table_name TEXT NOT NULL,
  -- 'row': a row to insert back; 'unarchive': a photo or file to make current again.
  kind TEXT NOT NULL CHECK (kind IN ('row', 'unarchive')),
  -- The row's columns as JSON, or {"id": …} for an unarchive.
  row TEXT NOT NULL CHECK (json_valid(row)),
  PRIMARY KEY (bin_id, position)
);

ALTER TABLE changes ADD COLUMN before TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(before));
