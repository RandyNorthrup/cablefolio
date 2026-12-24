-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0092: a product picture on a device model preset.
--
-- A preset says what a model is; it can now also say what the model looks
-- like. The picture's bytes live in the photos bucket under `picture_key`,
-- keyed afresh on every upload the way the report logo is (0064), so the
-- address the app builds with `picture_updated_at` can be cached for good.
-- Both are NULL on a preset without a picture, which is every preset
-- recorded before this, and those devices keep their line icon.
--
-- The picture belongs to the model, not to one device: a device is matched
-- to it by make and model (shared/schemas/item-preset.ts `modelKey`), so a
-- picture uploaded once is drawn on every device of that model at every
-- client, and nothing about one site travels with it.

ALTER TABLE item_presets ADD COLUMN picture_key TEXT;
ALTER TABLE item_presets ADD COLUMN picture_updated_at TEXT;

-- A key and a time are written together or not at all: a row that named
-- bytes without saying when they were written could not be cached, and one
-- that named a time without bytes would promise a picture there is not.
CREATE TRIGGER item_presets_picture_whole_insert
BEFORE INSERT ON item_presets
FOR EACH ROW WHEN (NEW.picture_key IS NULL) <> (NEW.picture_updated_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'A preset picture needs both its key and its time');
END;

CREATE TRIGGER item_presets_picture_whole_update
BEFORE UPDATE ON item_presets
FOR EACH ROW WHEN (NEW.picture_key IS NULL) <> (NEW.picture_updated_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'A preset picture needs both its key and its time');
END;
