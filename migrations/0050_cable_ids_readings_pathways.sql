-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0050: a first-class cable ID on every run, a run's tester readings
-- kept in full, and the pathways runs travel through.
--
-- I7 — cable IDs everywhere. A run carries a `cable_id` that is unique inside
-- its property and referenced wherever the run appears (the run page, the link,
-- the schedule, the report, the labels). `property_id` is denormalized onto the
-- run so that uniqueness can be a real database guarantee: a run always sits in
-- one room, and a room never leaves its property, so the copy never drifts.
-- Existing rows are numbered per property (CBL-0001, CBL-0002…) in creation
-- order, so every run has an ID the moment the migration lands; the app fills a
-- blank ID the same way when a run is added.
--
-- I9 — tester readings. `cable_readings` holds one row per test of a run
-- (many per run over its life): the wiremap verdict, the measured length, and
-- the certification figures a tester reports where they apply (NEXT margin and
-- insertion loss, in dB), with the tester and the day. The run's own
-- `test_result`/`tested_on`/`measured_length` stay the rolled-up summary the
-- dashboard already reads; the app keeps them in step with the latest reading.
--
-- I10 — pathways. `pathways` are the conduits, trays, J-hooks, sleeves, and
-- risers runs pass through, each with a capacity (how many cables it should
-- hold). `pathway_runs` is the run→pathway membership: a run may thread several
-- pathways, and a pathway carries many runs, so a pathway's fill is the count
-- of its runs and an over-full pathway raises an attention row.
--
-- Purely additive and forward-only: two ALTERs that keep every run row (both
-- new columns are backfilled, never null), and three new tables with their
-- indexes. Nothing is dropped, so no referenced table cascades on D1 (the rule
-- scripts/migrations.test.ts enforces); test/health.test.ts lists the tables.

-- `property_id` is denormalized so the cable-ID uniqueness index can be per
-- property. It carries no foreign key of its own: SQLite refuses to add a
-- REFERENCES column with a non-null default, and a drop already cascades away
-- with its property through its room (cable_drops.room_id → rooms.property_id),
-- so a real key would only be a second path to the same delete.
ALTER TABLE cable_drops ADD COLUMN property_id TEXT NOT NULL DEFAULT '';
ALTER TABLE cable_drops ADD COLUMN cable_id TEXT NOT NULL DEFAULT '';

-- Every run's property is the property of the room it sits in.
UPDATE cable_drops
SET property_id = (SELECT rooms.property_id FROM rooms WHERE rooms.id = cable_drops.room_id)
WHERE property_id = '';

-- Number the runs that have no cable ID yet, per property, in creation order:
-- CBL-0001, CBL-0002, … So an existing site reads with stable, human IDs at
-- once rather than waiting for each run to be edited.
UPDATE cable_drops
SET cable_id = (
  SELECT 'CBL-' || printf('%04d', numbered.rn)
  FROM (
    SELECT id AS cid,
      row_number() OVER (PARTITION BY property_id ORDER BY created_at, id) AS rn
    FROM cable_drops
  ) numbered
  WHERE numbered.cid = cable_drops.id
)
WHERE cable_id = '';

-- One cable ID per property: the app generates and checks against this, and
-- the index makes it a guarantee. Partial on a non-blank ID so a run that
-- somehow has none is never wrongly blocked.
CREATE UNIQUE INDEX idx_cable_drops_property_cable_id
  ON cable_drops (property_id, cable_id) WHERE cable_id <> '';
CREATE INDEX idx_cable_drops_property ON cable_drops (property_id);

CREATE TABLE cable_readings (
  id TEXT PRIMARY KEY,
  -- The run this reading is of; removing the run takes its readings.
  drop_id TEXT NOT NULL REFERENCES cable_drops (id) ON DELETE CASCADE,
  -- The day the tester certified the run, an ISO calendar day, or null.
  tested_on TEXT CHECK (tested_on IS NULL OR length(tested_on) = 10),
  -- The tester's verdict for this reading; a recorded reading always has one.
  result TEXT NOT NULL CHECK (result IN ('pass', 'fail', 'marginal')),
  -- The wiremap verdict (pin-to-pin continuity); '' when not a copper wiremap.
  wiremap TEXT NOT NULL DEFAULT '' CHECK (wiremap IN ('', 'pass', 'fail')),
  -- The measured length and its unit; null when the tester reported none.
  length_value REAL CHECK (length_value IS NULL OR length_value >= 0),
  length_unit TEXT NOT NULL DEFAULT 'ft' CHECK (length_unit IN ('ft', 'm')),
  -- Certification figures, in dB, where they apply: the worst-pair NEXT
  -- margin and the insertion loss (attenuation). Null when not measured.
  next_db REAL,
  attenuation_db REAL,
  -- The tester's make, model, or serial; '' until one is recorded.
  tester TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cable_readings_drop ON cable_readings (drop_id);

CREATE TABLE pathways (
  id TEXT PRIMARY KEY,
  -- The property the pathway is in; removing it takes its pathways.
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (
    kind IN ('conduit', 'tray', 'j_hook', 'sleeve', 'riser', 'duct', 'other')
  ),
  -- How many cables the pathway should hold; 0 when no ceiling is recorded.
  capacity INTEGER NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  -- The trade size or bore ("1 in EMT", "4 in sleeve"); '' until one is typed.
  trade_size TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_pathways_property ON pathways (property_id);

CREATE TABLE pathway_runs (
  -- The pathway and the run it carries; either side going takes the row.
  pathway_id TEXT NOT NULL REFERENCES pathways (id) ON DELETE CASCADE,
  drop_id TEXT NOT NULL REFERENCES cable_drops (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (pathway_id, drop_id)
);
CREATE INDEX idx_pathway_runs_drop ON pathway_runs (drop_id);
