-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0068: a plan image can have revisions.
--
-- A floor plan is redrawn: the architect sends sheet B, then sheet C. Until
-- now each arrival was a separate attachment with no pins on it, so the
-- technician re-pinned every device by hand and the old sheet sat beside the
-- new one with nothing to say which was current.
--
-- A revision is not a new kind of record. It is the same attachment row it
-- has always been, with one column saying which file it replaces:
--
--   * `supersedes_attachment_id` points from the NEW revision back to the one
--     it replaced. The head of a chain is the row nothing points at; that is
--     the current plan, and it is the one the lists, the plan view, and the
--     report show. Following the pointers back gives the older revisions,
--     newest first, and each of them still opens.
--
--   * ON DELETE SET NULL: deleting an older revision for good (a manager, on
--     an archived file) shortens the chain rather than taking the revisions
--     that came after it. The current plan is never at risk from tidying up
--     what came before it.
--
-- The pins are carried over by the route that uploads the revision
-- (worker/routes/attachments.ts), not here: they are copied into new
-- `plan_pins` rows against the new attachment, so the old revision keeps the
-- pins it had and the new one starts with the same devices in the same places.
--
-- What this does to existing rows: every attachment gets the column at NULL,
-- which is what each of them is — a file that supersedes nothing, and so the
-- head of its own one-file chain. Nothing is rebuilt, nothing is dropped, and
-- no cascade can fire.
--
-- No new table, so test/health.test.ts's census is unchanged.

ALTER TABLE attachments
  ADD COLUMN supersedes_attachment_id TEXT REFERENCES attachments (id) ON DELETE SET NULL;

-- Finding a file's successor (and so whether it is the head) without a scan.
CREATE INDEX idx_attachments_supersedes ON attachments (supersedes_attachment_id);
