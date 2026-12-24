-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0104: end of sale and end of support on a device model.
--
-- A device records its own support end (0029), typed per device because a
-- support contract can differ from one site to the next. The vendor's own
-- dates, though, belong to the model: when a model stops being sold and when
-- it stops getting firmware are the same for every unit of it. A preset is
-- where Project Map keeps what a model has, so the two dates live there.
--
-- A device is matched to its model the way its product picture already is
-- (0092): by make and model together (shared/schemas/item-preset.ts
-- `modelKey`), never by which preset it was made from, so a device typed by
-- hand still shows its model's dates. The date a device's lifecycle views go
-- by is its own support end when one is set, and its model's otherwise.
--
-- Dates are 'YYYY-MM-DD' text, NULL when unknown — which every preset is
-- until someone types one — exactly as the device's own lifecycle dates are.
-- Nothing reads them by index: the dashboard reads the few presets that
-- carry one.

ALTER TABLE item_presets ADD COLUMN sale_ends TEXT;
ALTER TABLE item_presets ADD COLUMN support_ends TEXT;
