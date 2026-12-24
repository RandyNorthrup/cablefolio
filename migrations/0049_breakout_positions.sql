-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0049: breakout positions on a link's ends, and the panel depth that
-- rides in a device's `details` JSON.
--
-- I2 — multi-position rear ports and breakout cables. A link end may now land
-- on a specific POSITION of a port: one leg of an MPO/breakout port that fans
-- out to several. Two nullable columns on `connections`, `a_position` and
-- `b_position`, carry it; a link recorded before I2 leaves both null, meaning
-- the whole port (a plain single-position jack), so every existing endpoint
-- reads unchanged. The per-port unique indexes are widened to key on the
-- position too, so one port can now carry one link per position while a plain
-- (null-position) port still allows only one link, exactly as before:
-- COALESCE(position, 0) folds a null position to 0, the slot a plain link
-- takes, so the old "one link per port" rule holds for null and each numbered
-- leg gets its own slot.
--
-- I3 — modular cassettes and I4 — panel numbering and layout live entirely in
-- a panel's `details` JSON (shared/item-types.ts: `cassettes`, `numberStart`,
-- `numberStep`, `numberByCassette`, `rearMirrorsFront`), the same place the
-- port model (B2/C2/C3/C4) already lives, so they need no column here: a panel
-- recorded before them simply has none of the keys and reads as a flat panel.
--
-- Purely additive and forward-only: two ALTERs that keep every link row and
-- take the new columns null, then the two per-port unique indexes are dropped
-- and recreated position-aware. No table is dropped, so nothing cascades on
-- D1 (the rule scripts/migrations.test.ts enforces); no table is added, so
-- test/health.test.ts is unchanged.

ALTER TABLE connections ADD COLUMN a_position INTEGER CHECK (a_position IS NULL OR a_position > 0);
ALTER TABLE connections ADD COLUMN b_position INTEGER CHECK (b_position IS NULL OR b_position > 0);

DROP INDEX idx_connections_a_port;
DROP INDEX idx_connections_b_port;

CREATE UNIQUE INDEX idx_connections_a_port
  ON connections (a_item_id, a_port, COALESCE(a_position, 0))
  WHERE a_port IS NOT NULL;
CREATE UNIQUE INDEX idx_connections_b_port
  ON connections (b_item_id, b_port, COALESCE(b_position, 0))
  WHERE b_port IS NOT NULL;
