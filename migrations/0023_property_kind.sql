-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0023: what kind of place a property is. Until now a property
-- was an address; the map drew every client as an office block whether it
-- was a company or a family home. `kind` says business or residential so
-- the property, and the client above it, can be drawn as what they are.
-- Existing rows are businesses, the app's original assumption; the owner
-- corrects the ones that are homes.

ALTER TABLE properties ADD COLUMN kind TEXT NOT NULL DEFAULT 'business'
  CHECK (kind IN ('business', 'residential'));
