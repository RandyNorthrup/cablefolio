-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0125: an organization on every backup destination.
--
-- `backup_destinations` (0121, from `main`) arrived as the installation's own
-- list. Each destination now belongs to one organization: it is that
-- organization's bucket, its nightly run exports that organization's data alone
-- (worker/backup/run.ts), and only that organization's managers see, change,
-- test, or run it. Its runs (`backup_runs`) reach the organization through
-- their destination and get no column.
--
-- The column is added as a nullable reference and back-filled to the default
-- organization, the only one there was when any existing destination was saved,
-- then held by triggers: never written without its organization, and never
-- moved to another. The sealed secret and passphrase are bound to the
-- destination's id (worker/backup/run.ts `backupSecretContext`), which no other
-- row can take, so a sealed value copied into another organization's
-- destination does not open there, and a destination that never moves keeps its
-- values with its organization.
--
-- A destination's name was unique across the installation; it is now unique
-- within its organization (two organizations may each have an "Offsite R2"), so
-- the index is made again with the organization in front.
--
-- Migration order: this sorts after main's 0120-0123.

ALTER TABLE backup_destinations ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE backup_destinations SET organization_id = '00000000-0000-4000-8000-000000000001';

DROP INDEX idx_backup_destinations_name;
CREATE UNIQUE INDEX idx_backup_destinations_name
  ON backup_destinations (organization_id, name COLLATE NOCASE);

CREATE TRIGGER trg_backup_destinations_organization_insert
BEFORE INSERT ON backup_destinations
FOR EACH ROW
WHEN NEW.organization_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a backup destination belongs to an organization');
END;

CREATE TRIGGER trg_backup_destinations_organization_update
BEFORE UPDATE OF organization_id ON backup_destinations
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a backup destination belongs to an organization');
END;
