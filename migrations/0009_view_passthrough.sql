-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0009: a saved topology view also remembers whether patch panels
-- are passed through (hidden, with the device-to-device runs behind them
-- drawn as one link and their lengths added up) or shown with each hop.

ALTER TABLE topology_views ADD COLUMN passthrough INTEGER NOT NULL DEFAULT 0 CHECK (passthrough IN (0, 1));
