-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0045: deepen a link. Until now a connection knew its medium, fiber
-- mode, termination, and the drop that carried it; the run (cable_drops) held
-- the cable type, color, length, and tester's verdict. A link made over a run
-- still reads those off the run, but a direct patch cord — a jumper in a rack,
-- a cord between two panels, a run drawn as a link with no cable_drop of its
-- own — had nowhere to record what it is made of. These columns give every link
-- a label (a cable ID or circuit number), a cable type, a color, a length, a
-- life-cycle status (planned, connected, decommissioning), and a tester's
-- verdict with the day it was taken.
--
-- Additive and forward-only: every existing connection keeps its row and
-- takes the new columns at their blanks — no label, no cable of its own
-- (a run-carried link reads the run's), the default connected status, and
-- untested. The connections table is referenced by nothing, but it is never
-- dropped here regardless: these are plain ALTERs (the rule in
-- scripts/migrations.test.ts, "rebuild migrations on D1").

ALTER TABLE connections ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN cable_type TEXT CHECK (
  cable_type IS NULL OR cable_type IN (
    'cat5e', 'cat6', 'cat6a', 'cat7',
    'fiber_om3', 'fiber_om4', 'fiber_os2',
    'coax_rg6', 'speaker_16_2', 'speaker_14_2', 'hdmi', 'other'
  )
);
ALTER TABLE connections ADD COLUMN color TEXT CHECK (
  color IS NULL OR color IN ('blue', 'green', 'orange', 'red', 'purple', 'yellow', 'pink', 'gray')
);
ALTER TABLE connections ADD COLUMN length_value REAL CHECK (length_value IS NULL OR length_value >= 0);
ALTER TABLE connections ADD COLUMN length_unit TEXT NOT NULL DEFAULT 'ft' CHECK (length_unit IN ('ft', 'm'));
ALTER TABLE connections ADD COLUMN link_status TEXT NOT NULL DEFAULT 'connected'
  CHECK (link_status IN ('planned', 'connected', 'decommissioning'));
ALTER TABLE connections ADD COLUMN tested_on TEXT;
ALTER TABLE connections ADD COLUMN test_result TEXT NOT NULL DEFAULT ''
  CHECK (test_result IN ('', 'pass', 'fail', 'marginal'));
