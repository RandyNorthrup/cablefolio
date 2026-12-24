-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0029: an item's place in its life, and each Wi-Fi radio as a row.
--
-- Every documentation tool a technician has used before this one records
-- when a device was bought and installed, when its warranty and vendor
-- support run out, and who sold it; Project Map only had free-form extras.
-- Items now carry those as columns so the dashboard can count what is near
-- the end of its cover, a status (planned, installed, spare, retired) so a
-- device that is not in service yet, or no longer, is marked as such in
-- every list, and the supplier and order reference for the paperwork.
-- 'installed' is what every existing item is: it is the norm, and the only
-- status the app stays quiet about. Dates are 'YYYY-MM-DD' text, null when
-- unknown; none is indexed, since the counts that read them scan a table
-- that is small by nature.
--
-- Access points (and routers with Wi-Fi) recorded one "channel" text field
-- for what is really one setting per radio. `details.radios` is now a list
-- of { band, channel, width, txPower }; a recorded channel becomes the first
-- radio's channel, with its band unknown, so nothing that was typed is lost,
-- and the old key goes so one setting has one home.

ALTER TABLE items ADD COLUMN status TEXT NOT NULL DEFAULT 'installed'
  CHECK (status IN ('planned', 'installed', 'spare', 'retired'));
ALTER TABLE items ADD COLUMN purchased_on TEXT;
ALTER TABLE items ADD COLUMN installed_on TEXT;
ALTER TABLE items ADD COLUMN warranty_ends TEXT;
ALTER TABLE items ADD COLUMN support_ends TEXT;
ALTER TABLE items ADD COLUMN supplier TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN order_ref TEXT NOT NULL DEFAULT '';

UPDATE items
SET details = json_set(
  json_remove(details, '$.channel'),
  '$.radios',
  json_array(
    json_object(
      'band', '',
      'channel', json_extract(details, '$.channel'),
      'width', '',
      'txPower', ''
    )
  )
)
WHERE type IN ('access_point', 'router')
  AND json_type(details, '$.channel') = 'text'
  AND json_extract(details, '$.channel') <> '';

UPDATE items
SET details = json_remove(details, '$.channel')
WHERE type IN ('access_point', 'router')
  AND json_type(details, '$.channel') IS NOT NULL;
