-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0132: monthly circuit cost for telecom audits. Stores non-negative
-- whole cents (matching items.cost_cents); NULL when the monthly recurring
-- charge has not been recorded. Purely additive.

ALTER TABLE circuits
  ADD COLUMN monthly_cost_cents INTEGER
  CHECK (monthly_cost_cents IS NULL OR monthly_cost_cents >= 0);
