-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0141: a custom asset type's name is unique within its organization.
--
-- 0052 wrote `name` with an inline UNIQUE, from when an installation was one
-- organization. SQLite cannot drop that constraint without a rebuild, and
-- `records` references `custom_types` by foreign key, so the table may NOT be
-- rebuilt (the rule in scripts/migrations.test.ts). Two organizations could
-- therefore not both have an "Access point" type, and the refusal told one that
-- somebody else had the name.
--
-- The constraint is left behind instead: the old column becomes `retired_name`
-- and holds the row's own id, which is unique already, and a new `name` column
-- takes the names. The index of 0107 is made again over the new column, so a
-- name is still held once in an organization, whatever its case. Every insert
-- fills `retired_name` with the id (worker/db/custom-types.ts and
-- worker/backup/restore.ts); nothing reads it, and it never leaves in an export.

DROP INDEX idx_custom_types_organization_name;

ALTER TABLE custom_types RENAME COLUMN name TO retired_name;
ALTER TABLE custom_types ADD COLUMN name TEXT NOT NULL DEFAULT '' COLLATE NOCASE;
UPDATE custom_types SET name = retired_name;
UPDATE custom_types SET retired_name = id;

CREATE UNIQUE INDEX idx_custom_types_organization_name ON custom_types (organization_id, lower(name));
