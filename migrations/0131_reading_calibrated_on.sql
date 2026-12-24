-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0131: tester calibration date on cable readings. Records the
-- calendar day ('YYYY-MM-DD') the cable certifier or tester was last calibrated
-- when taking a reading (typed by hand or imported from a Fluke LinkWare /
-- NetAlly Link-Live CSV). Purely additive nullable column; every reading
-- written before this migration keeps NULL.

ALTER TABLE cable_readings
  ADD COLUMN calibrated_on TEXT
  CHECK (
    calibrated_on IS NULL
    OR (length(calibrated_on) = 10 AND calibrated_on GLOB '????-??-??')
  );
