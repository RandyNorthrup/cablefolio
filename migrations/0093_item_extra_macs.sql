-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0093: more than one MAC per device.
--
-- A NAS with two NICs, a server with a management port, a laptop with wired
-- and Wi-Fi interfaces: each carries an address of its own, and until now a
-- device had room for one. `extra_macs` holds the rest as a JSON list of
-- { "mac": "aa:bb:cc:dd:ee:ff", "label": "NIC 2" }, beside `mac_address`,
-- which stays the device's main MAC exactly as it was, so every device
-- recorded before this reads unchanged and takes the empty list.
--
-- A JSON column rather than a table of its own, the way `extras` and
-- `details` sit on the row: the list travels with the device through every
-- path that already carries one — an edit and its revert, a copy, the
-- export, the offline copy, the recycle bin — and is never read apart from
-- it. Search looks inside it with json_each (worker/db/search.ts), and the
-- import's duplicate check reads it with the rest of the device.
--
-- A plain ALTER, so nothing is dropped and no ON DELETE action runs (the
-- rule scripts/migrations.test.ts enforces).

ALTER TABLE items ADD COLUMN extra_macs TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(extra_macs) AND json_type(extra_macs) = 'array');
