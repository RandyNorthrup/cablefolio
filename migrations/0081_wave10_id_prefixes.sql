-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0081: short-ID prefixes for the device types Wave 10 adds.
-- 
--
-- The allocator trigger from 0051 reads the prefix for a new device out of
-- `naming_schemes.prefixes` — `json_extract(prefixes, '$.' || NEW.type)` —
-- and `items.identifier` is NOT NULL, so a type the stored map does not name
-- cannot be saved at all. The registry in shared/naming.ts has the default
-- for every type; this brings the one stored row up to it.
--
-- `json_patch(defaults, prefixes)` applies the stored map over the defaults,
-- so the defaults fill only the gaps and an override someone has typed on the
-- naming page is kept exactly as it was.
--
-- scripts/migrations.test.ts asserts that every naming type has a prefix once
-- the migrations have run, so a later type cannot be added without one.

UPDATE naming_schemes
SET
  prefixes = json_patch(
    json('{
      "laptop": "LT",
      "screen": "SCR",
      "printer_3d": "P3D",
      "media_converter": "MC",
      "splitter": "SPL",
      "amplifier": "AMP",
      "receiver": "RCV",
      "projector": "PRJ",
      "speaker": "SPK",
      "keypad": "KP",
      "thermostat": "TSTAT",
      "sensor": "SEN"
    }'),
    prefixes
  ),
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'account';
