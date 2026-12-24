-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0066: a floor can be the site itself.
--
-- A property's outdoor equipment — a camera on a pole, a pedestal at the gate,
-- an AP on an outbuilding — has nowhere to be drawn. Every floor is a story,
-- and a story's plan is the inside of a building. Docusnap draws a site map
-- instead: one aerial or campus picture with the outdoor kit placed on it.
--
-- That needs no second drawing surface. A site is a floor whose plan happens to
-- be a picture from above: it takes the same underlay, the same scale, the same
-- room outlines (an external location from migration 0014 is a room like any
-- other), the same markers, the same connection lines, and the same report
-- drawing. All it needs is to say which of the two it is, so the app can name
-- it "Site" rather than "Floor 3" and order it apart from the stories.
--
-- What this does to existing rows: every floor already drawn becomes a floor of
-- kind 'floor', which is what each of them is. Nothing else about a floor, a
-- shape, a pin, or a room changes; no table is rebuilt and none is dropped, so
-- no cascade can fire.
--
-- NOT NULL is kept, which an added column may do as long as it has a non-null
-- default — the same shape migration 0061 used. Here the default is also the
-- permanent value for every row written before this, not a placeholder.
--
-- No new table, so test/health.test.ts's census is unchanged.

ALTER TABLE floors
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'floor' CHECK (kind IN ('floor', 'site'));
