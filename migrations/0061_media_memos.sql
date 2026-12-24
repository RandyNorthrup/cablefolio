-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0061: video and audio memos on any node.
--
-- A short video or a spoken note is the fastest record a technician can make
-- with one hand on a ladder, and the app had nowhere to put one: attachments
-- took PDFs, images, text, and tester or config exports, and nothing else.
--
-- A memo is an attachment like every other file — it hangs off any of the six
-- node kinds, is archived with a reason rather than deleted, is named (never
-- embedded) in the report, is found by search, and travels in the export. Only
-- two things about it are new, and both are here:
--
--   * `kind` gains 'video' and 'audio', so a memo says what it is beside the
--     manuals and the invoices, and so the per-kind size ceilings
--     (VIDEO_MAX_BYTES, AUDIO_MAX_BYTES) have something to key on. The
--     `content_type` column has never had a CHECK, so the new media types need
--     nothing here; what the bytes actually are is decided by their magic
--     bytes in worker/photos/sniff.ts, exactly as an image's is.
--
--   * `duration_seconds` records how long the memo runs, read off the file by
--     the browser before it is uploaded, so a list can say "Video · 0:42"
--     without fetching the bytes. Null means the browser could not read it (a
--     stream with no duration in its header, a file it would not decode), and
--     the list says so rather than claiming a length.
--
-- SQLite cannot relax a column CHECK in place, and `attachments` may NOT be
-- rebuilt: D1 runs each migration inside a transaction where `PRAGMA
-- foreign_keys=OFF` has no effect, so dropping the table would fire
-- `plan_pins`'s ON DELETE CASCADE and take every floor-plan pin with it (the
-- rule in scripts/migrations.test.ts). The CHECK is replaced column-wise
-- instead, the way migration 0047 relaxed the rack units: add the new column,
-- copy the values across, drop the old column, and rename the new one into its
-- place. No table is dropped, so no cascade can fire, and every file recorded
-- before this keeps its kind.
--
-- No new table, so test/health.test.ts's census is unchanged.

-- NOT NULL is kept, which an added column may do as long as it has a non-null
-- default; the default is only what the column holds for the instant between
-- the ALTER and the UPDATE below, and every existing row then takes its real
-- kind back.
ALTER TABLE attachments
  ADD COLUMN kind_media TEXT NOT NULL DEFAULT 'other' CHECK (
    kind_media IN ('manual', 'config', 'test', 'plan', 'invoice', 'video', 'audio', 'other')
  );
UPDATE attachments SET kind_media = kind;
ALTER TABLE attachments DROP COLUMN kind;
ALTER TABLE attachments RENAME COLUMN kind_media TO kind;

-- How long the memo runs, in whole seconds; null when the browser could not
-- read a duration, and never negative. A file that is not a memo carries null.
ALTER TABLE attachments ADD COLUMN duration_seconds INTEGER
  CHECK (duration_seconds IS NULL OR duration_seconds >= 0);
