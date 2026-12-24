-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0060: where a photo was taken.
--
-- A photo already records the moment the shutter fired (migration 0039, read
-- from EXIF DateTimeOriginal in the browser before the re-encode strips the
-- rest of the block). L1 adds the other half a field record wants: where the
-- technician was standing. The browser asks its Geolocation API once per
-- session at capture time and sends the reading as its own field, exactly as
-- it sends the EXIF date — so the picture's own metadata is still stripped and
-- the only location that ever reaches the Worker is the one the person allowed.
--
-- All three columns are nullable, because a point is optional in every
-- direction: the browser may have no Geolocation API, the person may refuse
-- it, the fix may time out, and every photo taken before this migration has
-- none. A refusal never blocks an upload; the photo is filed without a point.
--
-- latitude and longitude are only ever written together (a half point is not
-- a place). SQLite cannot add a table-level CHECK by ALTER, so the pairing is
-- enforced where it is created: shared/schemas/photo.ts parses the field as
-- one object with both numbers, and worker/db/photos.ts writes the pair or two
-- NULLs. The per-column CHECKs below are what the database can guarantee on
-- its own: a coordinate inside the range coordinates have.
--
-- accuracy_m is the radius of uncertainty the browser reported, in meters. It
-- is shown beside the point ("±12 m") so a reading taken indoors is not read as
-- a survey mark. Null when the browser reported none.
--
-- Purely additive and forward-only: three ALTERs on a table that is never
-- rebuilt, so no row is touched and no cascade can fire (the rule
-- scripts/migrations.test.ts enforces). No new table, so test/health.test.ts's
-- census is unchanged.

ALTER TABLE photos ADD COLUMN latitude REAL
  CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90));
ALTER TABLE photos ADD COLUMN longitude REAL
  CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));
ALTER TABLE photos ADD COLUMN accuracy_m REAL
  CHECK (accuracy_m IS NULL OR accuracy_m >= 0);

-- The timeline reads every current photo under a property in the order the
-- camera recorded them, falling back to the upload time, and the map picture
-- reads the placed ones. Both walk the node index above; this index makes the
-- ordering itself cheap rather than a sort of the whole table.
CREATE INDEX idx_photos_taken_at ON photos (taken_at, created_at);
