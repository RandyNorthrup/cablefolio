-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0028: remember when a property's address was last looked up.
--
-- 0025 added latitude and longitude but only a create or an address edit
-- filled them, so every property from before it stayed unplaced and its
-- page said the address could not be placed. A read now looks the address
-- up when the point is missing (worker/routes/place.ts ensurePlaced) and
-- records the attempt here, so a failed lookup is retried after a pause
-- rather than on every page view. Null means never tried.

ALTER TABLE properties ADD COLUMN placed_at TEXT;
