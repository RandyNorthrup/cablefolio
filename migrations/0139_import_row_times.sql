-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0139: when an import row was filed.
--
-- Accepting a proposed password writes over the one a vault entry holds, and
-- rejecting a contact, an article, a record, a VLAN, or a vault entry an
-- import made deletes it for good. Both have to know whether somebody has
-- edited the record since, and the row never said when it was made. A row
-- from before this one says '' and is decided as it always was.

ALTER TABLE import_rows ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
