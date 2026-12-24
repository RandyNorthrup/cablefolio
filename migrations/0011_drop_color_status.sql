-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0011: a cable run has a color of its own on the map (blue when none
-- is chosen) and a status: active, or spare. A spare run is pulled but links
-- nothing; it only says where it comes from and where it goes. A saved topology
-- view also remembers which run states it shows.

ALTER TABLE cable_drops ADD COLUMN color TEXT CHECK (
  color IS NULL OR color IN ('blue', 'green', 'orange', 'red', 'purple', 'yellow', 'pink', 'gray')
);
ALTER TABLE cable_drops ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'spare'));
ALTER TABLE topology_views ADD COLUMN run_states TEXT NOT NULL DEFAULT '[]';
