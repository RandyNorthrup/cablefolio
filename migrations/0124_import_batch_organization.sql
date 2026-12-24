-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0124: an organization on every import batch.
--
-- `import_batches` (0120, from `main`) arrived without an organization. A batch
-- into one client reaches its organization through that client, but an
-- account-wide migration (an IT Glue or Hudu export, which makes clients of its
-- own) has no client, so the batch carries `organization_id` itself, the way
-- `changes` and `recycle_bin` do (0107). Its rows (`import_rows`) reach the
-- organization through their batch and get no column.
--
-- The column is added as a nullable reference (SQLite gives a referencing
-- column added later a NULL default) and back-filled: a batch into a client
-- takes that client's organization, and an account-wide batch the default
-- organization's — on the installation this branch is cut over from, every
-- batch was made before there was any other. Triggers then hold it: a batch is
-- never written without its organization, a batch into a client belongs to that
-- client's organization, and neither the organization nor the client of a batch
-- ever changes. Removing the organization takes its batches (and through them
-- their rows) with it, as an API token's are.
--
-- Migration order: this sorts after main's 0120-0123. On a fresh database it
-- runs right after 0123; on the production database at the cutover, 0120-0123
-- were applied long before 0106-0111, and this back-fill is what files the
-- batches made in between.

ALTER TABLE import_batches ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE import_batches SET organization_id = coalesce(
  (SELECT organization_id FROM clients WHERE clients.id = import_batches.client_id),
  '00000000-0000-4000-8000-000000000001'
);

CREATE INDEX idx_import_batches_organization ON import_batches (organization_id, created_at);

CREATE TRIGGER trg_import_batches_organization_insert
BEFORE INSERT ON import_batches
FOR EACH ROW
WHEN NEW.organization_id IS NULL
  OR (NEW.client_id IS NOT NULL
      AND (SELECT organization_id FROM clients WHERE id = NEW.client_id) IS NOT NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'an import belongs to its client''s organization');
END;

CREATE TRIGGER trg_import_batches_organization_update
BEFORE UPDATE OF organization_id, client_id ON import_batches
FOR EACH ROW
WHEN NEW.organization_id IS NULL
  OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.client_id IS NOT OLD.client_id
BEGIN
  SELECT RAISE(ABORT, 'an import belongs to its client''s organization');
END;
