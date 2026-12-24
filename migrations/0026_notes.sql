-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0026: a running log of notes instead of one free-text field.
--
-- Clients, properties, rooms, racks, items, and cable drops each had a
-- single `notes` column that the entity form overwrote in place, so a
-- second technician's remark replaced the first and nobody could tell who
-- wrote what, or when. A note is now a row: which node it is about, who
-- wrote it (the account id for joins, the username and display name copied
-- so the row still reads when the account is gone), the body, and when.
-- Notes are listed newest first on the node's page and go with their node
-- (worker/db/notes.ts deletes them in the cascade batch, like photos).
--
-- Every existing non-empty `notes` value becomes one note row with no
-- author — it is not known who wrote it — stamped with the row's last
-- update, so nothing that was written is lost. Then the six columns are
-- dropped: none is indexed, referenced, or named in a CHECK, so SQLite's
-- DROP COLUMN applies in place without a rebuild.

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  -- One of shared/schemas/note.ts NOTE_NODE_TYPES; the Worker refuses anything else.
  node_type TEXT NOT NULL CHECK (length(node_type) BETWEEN 1 AND 20),
  node_id TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_notes_node ON notes (node_type, node_id, created_at);

-- A random UUID v4 in SQL, the shape the Worker's crypto.randomUUID() makes,
-- so an imported note has the same kind of id as one written through the API.
INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'client', id, NULL, '', '', notes, updated_at
FROM clients WHERE notes <> '';

INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'property', id, NULL, '', '', notes, updated_at
FROM properties WHERE notes <> '';

INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'room', id, NULL, '', '', notes, updated_at
FROM rooms WHERE notes <> '';

INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'rack', id, NULL, '', '', notes, updated_at
FROM racks WHERE notes <> '';

INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'item', id, NULL, '', '', notes, updated_at
FROM items WHERE notes <> '';

INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'drop', id, NULL, '', '', notes, updated_at
FROM cable_drops WHERE notes <> '';

ALTER TABLE clients DROP COLUMN notes;
ALTER TABLE properties DROP COLUMN notes;
ALTER TABLE rooms DROP COLUMN notes;
ALTER TABLE racks DROP COLUMN notes;
ALTER TABLE items DROP COLUMN notes;
ALTER TABLE cable_drops DROP COLUMN notes;
