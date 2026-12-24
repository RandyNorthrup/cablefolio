-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0140: which bucket a backup run wrote to.
--
-- Retention deletes a destination's older backups from the bucket the
-- destination names now. After somebody pointed it at another bucket that was
-- the wrong one: the delete found nothing, answered as if it had worked, and
-- the old backup was marked as gone while it was still there. A run now keeps
-- where it wrote (endpoint and bucket), and retention looks only at runs
-- written where the destination points. A run from before this one says '' and
-- is taken to be there, as it always was.

ALTER TABLE backup_runs ADD COLUMN target TEXT NOT NULL DEFAULT '';
