-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0007: change history. Every write to the map (a node added,
-- edited, moved, reordered, copied, or removed; a link made or broken; a
-- photo added, captioned, or removed) leaves one row saying who did it,
-- when, to which node, and what changed (field by field for edits). Rows
-- are never updated and never deleted with their node: a room's removal is
-- still readable from the property above it. `path_ids` holds every id from
-- the client down to the node (and, for a link, the far device's path too)
-- as '/id/id/…/', so the history of a node is every row whose path contains
-- its id. `user_id` is kept for joins but `username` is copied so the row
-- still reads when the account is gone.

CREATE TABLE changes (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL,
  action TEXT NOT NULL CHECK (
    action IN (
      'created',
      'updated',
      'deleted',
      'moved',
      'reordered',
      'duplicated',
      'linked',
      'unlinked',
      'photo_added',
      'photo_changed',
      'photo_removed'
    )
  ),
  node_type TEXT NOT NULL CHECK (
    node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop')
  ),
  node_id TEXT NOT NULL,
  node_name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL DEFAULT '[]',
  path TEXT NOT NULL DEFAULT '[]',
  path_ids TEXT NOT NULL
);

CREATE INDEX idx_changes_at ON changes (at);
