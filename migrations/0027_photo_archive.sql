-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0027: photos are archived, not deleted.
--
-- The owner's words: "we need to be able to archive photos for things that
-- change but we need historical record", with the person, the time, and a
-- reason recorded, and "if you delete an item all attached photos should
-- be archived". So a photo row gains an archive block and, because the
-- node it hung off may be gone by the time anyone looks, a copy of that
-- node's name and its path from the client down, captured at the moment of
-- archiving. `client_id` is the client above the node, filled for every
-- existing row here and by the upload route from now on, so a client's
-- archived photos can be listed without walking a tree that may no longer
-- exist. No foreign key on `archived_by` or `client_id`: an archived photo
-- outlives both the account and the client (a manager removes it for good
-- with DELETE /api/photos/:id).

ALTER TABLE photos ADD COLUMN archived_at TEXT;
ALTER TABLE photos ADD COLUMN archived_by TEXT;
ALTER TABLE photos ADD COLUMN archived_by_username TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN archive_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN client_id TEXT;
ALTER TABLE photos ADD COLUMN node_name TEXT NOT NULL DEFAULT '';
-- JSON array of { type, id, name } from the client down to the node (shared/schemas/common.ts pathSchema).
ALTER TABLE photos ADD COLUMN path TEXT NOT NULL DEFAULT '[]';

-- Backfill the client above every existing photo, one node type at a time.
UPDATE photos SET client_id = (
  SELECT p.client_id FROM properties p WHERE p.id = photos.node_id
) WHERE node_type = 'property';

UPDATE photos SET client_id = (
  SELECT p.client_id FROM rooms r JOIN properties p ON p.id = r.property_id WHERE r.id = photos.node_id
) WHERE node_type = 'room';

UPDATE photos SET client_id = (
  SELECT p.client_id FROM racks k
  JOIN rooms r ON r.id = k.room_id
  JOIN properties p ON p.id = r.property_id
  WHERE k.id = photos.node_id
) WHERE node_type = 'rack';

UPDATE photos SET client_id = (
  SELECT p.client_id FROM items i JOIN properties p ON p.id = i.property_id WHERE i.id = photos.node_id
) WHERE node_type = 'item';

CREATE INDEX idx_photos_client_archived ON photos (client_id, archived_at);
