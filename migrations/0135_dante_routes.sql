-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0135: property-scoped Dante audio routing tables. Records TX
-- device/channel -> RX device/channel subscriptions (manual entry or imported
-- from a Dante Controller preset XML / CSV file). Cascades cleanly when its
-- property is removed. Purely additive.

CREATE TABLE dante_routes (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  tx_device TEXT NOT NULL CHECK (length(tx_device) BETWEEN 1 AND 120),
  tx_channel TEXT NOT NULL CHECK (length(tx_channel) BETWEEN 1 AND 120),
  rx_device TEXT NOT NULL CHECK (length(rx_device) BETWEEN 1 AND 120),
  rx_channel TEXT NOT NULL CHECK (length(rx_channel) BETWEEN 1 AND 120),
  sample_rate TEXT NOT NULL DEFAULT '' CHECK (length(sample_rate) <= 40),
  encoding TEXT NOT NULL DEFAULT '' CHECK (length(encoding) <= 40),
  multicast_flow TEXT NOT NULL DEFAULT '' CHECK (length(multicast_flow) <= 80),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_dante_routes_property
  ON dante_routes (property_id, sort_order, created_at, id);
