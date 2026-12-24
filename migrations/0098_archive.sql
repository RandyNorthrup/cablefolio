-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0098: archive a client or a property.
--
-- A client who stopped calling, a site that was sold: until now the only way
-- to get one out of the lists was to delete it, and a delete takes the whole
-- record with it (into the recycle bin for a while, then gone). Archiving is
-- the other door. An archived client or property stays exactly as it was —
-- in search (marked), in the export, in its reports — but drops out of the
-- client list, the rail, the "Needs attention" lists, and the Resources
-- tables unless "Show archived" is on, and it is read-only: the Worker
-- refuses any write under it with a message that names unarchiving as the
-- way back (worker/http/archive-guard.ts). A manager archives and
-- unarchives; each is a history row.
--
-- `archived_by` is the manager's shown name copied onto the row, the way a
-- note keeps its author's, so the banner still reads after the account is
-- gone. Archiving does not move `updated_at`: it is not an edit of the row's
-- fields, and the history row reports the node to the sync manifest instead.
--
-- Nullable or constant defaults throughout, so SQLite adds the columns in
-- place without a rebuild, and every row reads as not archived.

ALTER TABLE clients ADD COLUMN archived_at TEXT;
ALTER TABLE clients ADD COLUMN archived_by TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN archived_at TEXT;
ALTER TABLE properties ADD COLUMN archived_by TEXT NOT NULL DEFAULT '';
