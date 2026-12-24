-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0130: work-order close gate reason. Records the technician's
-- explanation when a work order is closed while one or more listed records have
-- neither been edited nor verified since the order opened. Cleared
-- automatically when the work order is moved back out of `done`. Migration
-- numbers 0106-0119 and 0124-0129 belong to the `saas` branch (AGENTS.md);
-- `main` resumes its sequence at 0130.

ALTER TABLE work_orders
  ADD COLUMN close_reason TEXT NOT NULL DEFAULT ''
  CHECK (length(close_reason) <= 500);
