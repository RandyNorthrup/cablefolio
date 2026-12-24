-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0039: when a photo was taken, and what it shows.
--
-- The browser strips every scrap of metadata from a picked image before it
-- is uploaded (src/photos/prepare.ts re-encodes it), which is what keeps a
-- client's location out of the app — but it also threw away the one field a
-- site record wants: the moment the shutter fired. The browser now reads
-- EXIF DateTimeOriginal itself (src/photos/exif.ts) and sends it as a
-- separate field, so the date survives without any of the rest of the EXIF
-- block ever reaching the Worker. Null means the picked file carried no
-- DateTimeOriginal (a screenshot, a re-saved image, a camera with no clock).
--
-- `tags` is a JSON array of short labels ("before", "rack rear", "damage")
-- typed on the upload panel, so a visit's photos can be told apart later and
-- found by search. It is never null: a photo with no tags carries '[]', the
-- same way `path` does on the archive block from migration 0027. The CHECK
-- keeps a malformed value out of the column even if a future caller forgets
-- to encode it; every read parses the array with the shared schema.

ALTER TABLE photos ADD COLUMN taken_at TEXT;
ALTER TABLE photos ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(tags) AND json_type(tags) = 'array');
