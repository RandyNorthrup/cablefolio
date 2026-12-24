-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0013: a switch no longer has a free-text "uplink" detail. An
-- uplink is a connected device, recorded as a normal link in the Links
-- section, so the redundant field is removed. Strip any stored value from
-- existing switches so a strict re-save or duplicate does not choke on the
-- unknown key.

UPDATE items
SET details = json_remove(details, '$.uplink')
WHERE type = 'switch' AND json_extract(details, '$.uplink') IS NOT NULL;
