-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0018: encrypted device credentials, and a change history whose
-- action list lives in code.
--
-- `item_credentials` holds one sealed value per item: AES-256-GCM under the
-- Worker's CREDENTIAL_KEY, with the item's id bound in as associated data
-- (worker/crypto/aead.ts). The database never holds a plaintext, and the
-- row goes with its item. `updated_by` is the account that last saved it,
-- kept as a bare id so an account's removal does not touch the row.
--
-- The `changes` table listed every action in a CHECK; the three credential
-- actions (set, removed, revealed) would have meant a rebuild for each new
-- verb, so the list is dropped the way 0016 dropped the item-type list:
-- shared/schemas/history.ts owns it and the Worker only writes those.
-- Nothing references `changes`, so the rebuild is a plain copy, still done
-- with foreign keys off for the same reasons as 0015.

CREATE TABLE item_credentials (
  item_id TEXT PRIMARY KEY REFERENCES items (id) ON DELETE CASCADE,
  sealed TEXT NOT NULL CHECK (length(sealed) > 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

PRAGMA foreign_keys=OFF;

CREATE TABLE changes_new (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL,
  -- One of the actions in shared/schemas/history.ts.
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 40),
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

INSERT INTO changes_new (
  id, at, user_id, username, action, node_type, node_id, node_name, summary, fields, path, path_ids
)
SELECT
  id, at, user_id, username, action, node_type, node_id, node_name, summary, fields, path, path_ids
FROM changes;

DROP TABLE changes;
ALTER TABLE changes_new RENAME TO changes;

CREATE INDEX idx_changes_at ON changes (at);

PRAGMA foreign_keys=ON;
