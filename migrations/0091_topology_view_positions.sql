-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0091: a manual layout on a saved topology view.
--
-- A view already keeps a scope and its filters; it now also keeps where the
-- map's nodes were dragged to. `positions` is a JSON object of node id to
-- {"x": number, "y": number} in the map's own drawing units — the same units
-- shared/topology.ts lays the automatic map out in — so a saved view redraws
-- exactly as it was arranged, in the page, the SVG and PNG downloads, the
-- draw.io file, and the report's inline map alike.
--
-- An empty object is the automatic layout: that is what "Reset layout"
-- writes, and what every view recorded before this migration reads as. A
-- node the object does not name keeps the place the layout gave it, so
-- arranging one device never freezes the rest of the map.

ALTER TABLE topology_views
  ADD COLUMN positions TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(positions));
