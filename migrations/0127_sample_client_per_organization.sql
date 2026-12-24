-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0127: one sample client per organization.
--
-- 0123 (from `main`) holds at most one sample client in the installation with a
-- partial unique index on `clients (sample)`. On this branch every organization
-- may add the sample to its own estate and remove it again, so one
-- organization's sample must never stop another's: the index is made again over
-- the organization, one sample per organization. No row changes; an existing
-- sample belongs to the default organization like every client did before
-- 0107's back-fill, and stays its one sample.
--
-- Migration order: this sorts after main's 0120-0123.

DROP INDEX idx_clients_one_sample;

CREATE UNIQUE INDEX idx_clients_one_sample ON clients (organization_id) WHERE sample = 1;
