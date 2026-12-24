-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0133: optional PSA ticket references on work orders and notes.
-- Stores a human ticket code (e.g. "HALO-4821", "INC-1042", "#2049") and an
-- optional http(s) deep link to the external PSA ticket. Purely additive.

ALTER TABLE work_orders
  ADD COLUMN ticket_ref TEXT NOT NULL DEFAULT ''
  CHECK (length(ticket_ref) <= 80);

ALTER TABLE work_orders
  ADD COLUMN ticket_url TEXT NOT NULL DEFAULT ''
  CHECK (length(ticket_url) <= 500);

ALTER TABLE notes
  ADD COLUMN ticket_ref TEXT NOT NULL DEFAULT ''
  CHECK (length(ticket_ref) <= 80);

ALTER TABLE notes
  ADD COLUMN ticket_url TEXT NOT NULL DEFAULT ''
  CHECK (length(ticket_url) <= 500);
