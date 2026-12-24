-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0123: the sample client.
--
-- A new installation (or a new organization on the SaaS edition) can add a
-- sample client in one action — a compact copy of the demo estate's dental
-- practice (shared/demo-estate.ts, worker/db/sample-client.ts) — to see the app
-- full of the kind of documentation it holds, and remove it again in one
-- action. `sample` marks that client so the remove finds it and nothing else: 1
-- on the sample, 0 on every client a person made. At most one client is the
-- sample at a time, which the partial unique index holds.
--
-- Every existing client is a real one and keeps 0. Removing the sample goes
-- through the ordinary client delete, so it lands in the recycle bin like any
-- other client and can be put back within RECYCLE_BIN_RETENTION_DAYS.

ALTER TABLE clients ADD COLUMN sample INTEGER NOT NULL DEFAULT 0 CHECK (sample IN (0, 1));

CREATE UNIQUE INDEX idx_clients_one_sample ON clients (sample) WHERE sample = 1;
