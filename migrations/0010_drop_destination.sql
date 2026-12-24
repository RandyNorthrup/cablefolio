-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0010: a cable run knows where it goes as well as where it comes
-- from. `to_node_*` mirror `from_node_*`: the device (or room, or rack) the
-- run reaches, and the port it lands on there. When both ends of a run are
-- devices, the Worker keeps a link between them over the run (see
-- worker/routes/run-links.ts); the run is the cable.

ALTER TABLE cable_drops ADD COLUMN to_node_type TEXT CHECK (to_node_type IS NULL OR to_node_type IN ('room', 'rack', 'item'));
ALTER TABLE cable_drops ADD COLUMN to_node_id TEXT;
ALTER TABLE cable_drops ADD COLUMN to_port INTEGER CHECK (to_port IS NULL OR to_port > 0);
