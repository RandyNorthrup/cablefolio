-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0031: files on any node, and a cable run's test result.
--
-- Every documentation product keeps files on a record — the switch's
-- manual, a config export, the tester's PDF, the plan, the invoice — and
-- Project Map kept only photos. An attachment row is the file's record:
-- which node it hangs off (any of the six kinds, like a note), what kind of
-- file it is, an optional title beside the name it was uploaded with, the
-- content type the Worker derived from the bytes (never the browser's
-- word), its size, who added it (the account id for joins; the username
-- and display name copied so the row still reads once the account is
-- gone), and when. The bytes live in the photos bucket under a key the
-- Worker generates and the client never sees.
--
-- A file is archived, never quietly lost, with the same record a photo
-- keeps (migration 0027): who, when, why, and the node's name and path as
-- they were, so an archived file still reads after its node is deleted
-- (deleting a node archives its files in the same batch as its photos).
-- No foreign key on `archived_by`: the record outlives the account. Only a
-- manager removes an archived file for good.
--
-- Cable testers (a NetAlly or Fluke certifier) report a run as pass, fail,
-- or marginal on a date, with the length they measured. A run now carries
-- those three facts; '' means no result has been recorded, and the
-- measured length is in the run's own length unit.

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  -- One of shared/schemas/attachment.ts ATTACHMENT_NODE_TYPES.
  node_type TEXT NOT NULL CHECK (node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop')),
  node_id TEXT NOT NULL,
  -- One of shared/schemas/attachment.ts ATTACHMENT_KINDS.
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'config', 'test', 'plan', 'invoice', 'other')),
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  filename TEXT NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  archived_at TEXT,
  archived_by TEXT,
  archived_by_username TEXT NOT NULL DEFAULT '',
  archive_reason TEXT NOT NULL DEFAULT '',
  node_name TEXT NOT NULL DEFAULT '',
  -- JSON array of { type, id, name } from the client down to the node (shared/schemas/common.ts pathSchema).
  path TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX idx_attachments_node ON attachments (node_type, node_id, created_at);

-- ISO date (YYYY-MM-DD) of the test; null while the run has never been tested.
ALTER TABLE cable_drops ADD COLUMN tested_on TEXT;
ALTER TABLE cable_drops ADD COLUMN test_result TEXT NOT NULL DEFAULT '' CHECK (test_result IN ('', 'pass', 'fail', 'marginal'));
-- In the run's length_unit; null when the tester did not report one.
ALTER TABLE cable_drops ADD COLUMN measured_length REAL;
