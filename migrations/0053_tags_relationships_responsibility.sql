-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0053: cross-node records — tags, relationships, and a
-- responsible person, on any node.
--
-- Three features the research found and Project Map lacked. No existing table
-- is rebuilt. Tags and responsibility key their node the way photos and notes
-- do — a `node_type` from shared/schemas/common.ts NODE_TYPES and the node's id
-- — rather than a foreign key, because one row must be able to hang off any of
-- the six kinds of node. Delete triggers remove polymorphic references inside
-- the same transaction as the canonical cascade or direct endpoint deletion.
--
-- `tags`: a reusable free label, unique within its client regardless of case,
-- with an optional color from a small vocabulary (a color is never a tag's only
-- signal — the name is always shown). `node_tags`: one membership row per tag
-- on one node, so a tag can be shown on the node and its page can list every
-- node that carries it.
--
-- `relationships`: a typed, directed link between any two records — "depends
-- on", "backup of", "connected to", "documents", "controls", "part of". It is
-- shown on both ends (the far end reads the inverse), so a node's page reads
-- its outgoing and incoming links alike. The vocabulary lives in
-- shared/schemas/relationship.ts and is listed in the CHECK here.
--
-- `responsibilities`: a foreign-key reference to one contact or account.
-- Names are joined live rather than copied; deleting that person removes
-- their assignments. Relationships support tree nodes, articles, records,
-- current files, and credential metadata. No secret or ciphertext is stored
-- or selected by these annotation tables and their read models.

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- The label; TAG_NAME_MAX_LENGTH in shared/constants.ts. Unique per the index below.
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- One of shared/schemas/tag.ts TAG_COLORS; '' for a tag with no color.
  color TEXT NOT NULL DEFAULT '' CHECK (
    color IN ('', 'gray', 'red', 'amber', 'green', 'blue', 'violet', 'pink')
  ),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One tag under one name, whatever the case it is typed in.
CREATE UNIQUE INDEX idx_tags_name ON tags (client_id, name COLLATE NOCASE);

CREATE TABLE node_tags (
  id TEXT PRIMARY KEY,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  node_type TEXT NOT NULL CHECK (
    node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop')
  ),
  node_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- A tag sits on a node once.
CREATE UNIQUE INDEX idx_node_tags_unique ON node_tags (tag_id, node_type, node_id);
-- A node's tags, and (for the cascade) every membership beneath a node.
CREATE INDEX idx_node_tags_node ON node_tags (node_type, node_id);

CREATE TABLE relationships (
  id TEXT PRIMARY KEY,
  -- One of shared/schemas/relationship.ts RELATIONSHIP_KINDS.
  kind TEXT NOT NULL CHECK (
    kind IN ('depends_on', 'backup_of', 'connected_to', 'documents', 'controls', 'part_of')
  ),
  from_node_type TEXT NOT NULL CHECK (
    from_node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop', 'article', 'record', 'attachment', 'credential', 'vault', 'access')
  ),
  from_node_id TEXT NOT NULL,
  to_node_type TEXT NOT NULL CHECK (
    to_node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop', 'article', 'record', 'attachment', 'credential', 'vault', 'access')
  ),
  to_node_id TEXT NOT NULL,
  -- A note about the link; RELATIONSHIP_NOTE_MAX_LENGTH in shared/constants.ts.
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- A record never relates to itself.
  CHECK (NOT (from_node_type = to_node_type AND from_node_id = to_node_id))
);

-- One link of a kind between one ordered pair of records.
CREATE UNIQUE INDEX idx_relationships_pair ON relationships (
  from_node_type, from_node_id, to_node_type, to_node_id, kind
);
-- The links out of a node, and into it, for both-way display and the cascade.
CREATE INDEX idx_relationships_from ON relationships (from_node_type, from_node_id);
CREATE INDEX idx_relationships_to ON relationships (to_node_type, to_node_id);

CREATE TABLE responsibilities (
  id TEXT PRIMARY KEY,
  node_type TEXT NOT NULL CHECK (
    node_type IN ('client', 'property', 'room', 'rack', 'item', 'drop')
  ),
  node_id TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((user_id IS NOT NULL) <> (contact_id IS NOT NULL))
);

-- One responsible person per node.
CREATE UNIQUE INDEX idx_responsibilities_node ON responsibilities (node_type, node_id);

-- Polymorphic references are removed in the same transaction as their endpoint.
CREATE TRIGGER cleanup_client_annotations AFTER DELETE ON clients
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'client' AND from_node_id = OLD.id)
    OR (to_node_type = 'client' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'client' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'client' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_property_annotations AFTER DELETE ON properties
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'property' AND from_node_id = OLD.id)
    OR (to_node_type = 'property' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'property' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'property' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_room_annotations AFTER DELETE ON rooms
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'room' AND from_node_id = OLD.id)
    OR (to_node_type = 'room' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'room' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'room' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_rack_annotations AFTER DELETE ON racks
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'rack' AND from_node_id = OLD.id)
    OR (to_node_type = 'rack' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'rack' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'rack' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_item_annotations AFTER DELETE ON items
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'item' AND from_node_id = OLD.id)
    OR (to_node_type = 'item' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'item' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'item' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_drop_annotations AFTER DELETE ON cable_drops
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'drop' AND from_node_id = OLD.id)
    OR (to_node_type = 'drop' AND to_node_id = OLD.id);
  DELETE FROM node_tags WHERE node_type = 'drop' AND node_id = OLD.id;
  DELETE FROM responsibilities WHERE node_type = 'drop' AND node_id = OLD.id;
END;

CREATE TRIGGER cleanup_article_annotations AFTER DELETE ON articles
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'article' AND from_node_id = OLD.id)
    OR (to_node_type = 'article' AND to_node_id = OLD.id);
END;

CREATE TRIGGER cleanup_record_annotations AFTER DELETE ON records
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'record' AND from_node_id = OLD.id)
    OR (to_node_type = 'record' AND to_node_id = OLD.id);
END;

CREATE TRIGGER cleanup_attachment_annotations AFTER DELETE ON attachments
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'attachment' AND from_node_id = OLD.id)
    OR (to_node_type = 'attachment' AND to_node_id = OLD.id);
END;

CREATE TRIGGER cleanup_credential_annotations AFTER DELETE ON item_credentials
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'credential' AND from_node_id = OLD.item_id)
    OR (to_node_type = 'credential' AND to_node_id = OLD.item_id);
END;

CREATE TRIGGER cleanup_vault_annotations AFTER DELETE ON client_credentials
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'vault' AND from_node_id = OLD.id)
    OR (to_node_type = 'vault' AND to_node_id = OLD.id);
END;

CREATE TRIGGER cleanup_access_annotations AFTER DELETE ON property_access
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'access' AND from_node_id = OLD.property_id)
    OR (to_node_type = 'access' AND to_node_id = OLD.property_id);
END;

CREATE TRIGGER cleanup_archived_attachment_relationships AFTER UPDATE OF archived_at ON attachments
WHEN NEW.archived_at IS NOT NULL
BEGIN
  DELETE FROM relationships WHERE (from_node_type = 'attachment' AND from_node_id = NEW.id)
    OR (to_node_type = 'attachment' AND to_node_id = NEW.id);
END;
