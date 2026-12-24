-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0138: name the person in every "last verified" stamp.
--
-- `verified_by` is the shown name of whoever saw a record on site, copied onto
-- the row so that it still reads after the account is gone (migration 0097).
-- Two later writers, accepting an import and closing a work order, stored the
-- account's id there instead, so the audit walk and the record pages showed a
-- UUID in the place of a name. Both now store the name; this puts right the
-- rows they had already written.
--
-- An id whose account is gone names nobody, and a UUID on the page helps
-- nobody either, so it is blanked: the stamp keeps its moment and reads
-- "Last verified 3 Mar 2026".

UPDATE rooms SET verified_by = coalesce(
  (SELECT coalesce(nullif(u.display_name, ''), u.username) FROM users u WHERE u.id = rooms.verified_by), '')
WHERE verified_by LIKE '________-____-____-____-____________';

UPDATE racks SET verified_by = coalesce(
  (SELECT coalesce(nullif(u.display_name, ''), u.username) FROM users u WHERE u.id = racks.verified_by), '')
WHERE verified_by LIKE '________-____-____-____-____________';

UPDATE items SET verified_by = coalesce(
  (SELECT coalesce(nullif(u.display_name, ''), u.username) FROM users u WHERE u.id = items.verified_by), '')
WHERE verified_by LIKE '________-____-____-____-____________';

UPDATE cable_drops SET verified_by = coalesce(
  (SELECT coalesce(nullif(u.display_name, ''), u.username) FROM users u WHERE u.id = cable_drops.verified_by), '')
WHERE verified_by LIKE '________-____-____-____-____________';
