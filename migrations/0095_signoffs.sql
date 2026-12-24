-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0095: customer sign-off on a checklist or a work order.
--
-- At handover the customer accepts the work: a name, a capacity, and a
-- signature drawn with a finger (or the name typed when drawing is not
-- possible), with the time and the account that captured it. A sign-off
-- signs exactly one checklist or one work order, named by its own foreign key
-- like a work-order line names its subject, and goes with it (ON DELETE
-- CASCADE, so a property or client delete takes it in the same statement and
-- the recycle bin keeps it with the rest).
--
-- While a sign-off stands (`reopened_at IS NULL`) the record it signs is
-- locked: the Worker refuses every edit of it. Only a manager re-opens it,
-- which stamps the sign-off with who, when, and why rather than deleting it,
-- so the history of what the customer accepted is never rewritten; a list
-- re-opened and signed again carries both. The partial unique indexes allow
-- one standing sign-off per record and any number of re-opened ones.
--
-- A drawn signature's bytes live in the photos bucket under `image_key`,
-- checked by the same magic-byte inspection a photo is; a typed one has no
-- image, and the CHECK keeps the method and the image in step. Nothing exists
-- before this migration, so there is nothing to backfill.

CREATE TABLE signoffs (
  id TEXT PRIMARY KEY,
  checklist_id TEXT REFERENCES checklists (id) ON DELETE CASCADE,
  work_order_id TEXT REFERENCES work_orders (id) ON DELETE CASCADE,
  signer_name TEXT NOT NULL CHECK (length(signer_name) BETWEEN 1 AND 120),
  signer_role TEXT NOT NULL DEFAULT '' CHECK (length(signer_role) <= 120),
  method TEXT NOT NULL CHECK (method IN ('drawn', 'typed')),
  image_key TEXT UNIQUE,
  content_type TEXT CHECK (content_type IS NULL OR content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER CHECK (size_bytes IS NULL OR size_bytes > 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  signed_at TEXT NOT NULL,
  -- The account that captured the signature; NULL once it is removed, the names kept.
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  reopened_at TEXT,
  reopened_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  reopened_by_username TEXT NOT NULL DEFAULT '',
  reopen_reason TEXT NOT NULL DEFAULT '' CHECK (length(reopen_reason) <= 500),
  CHECK ((checklist_id IS NOT NULL) + (work_order_id IS NOT NULL) = 1),
  CHECK ((method = 'drawn') = (image_key IS NOT NULL)),
  CHECK ((image_key IS NULL) = (content_type IS NULL)),
  CHECK ((reopened_at IS NULL) = (reopen_reason = ''))
);

CREATE INDEX idx_signoffs_checklist ON signoffs (checklist_id, signed_at) WHERE checklist_id IS NOT NULL;
CREATE INDEX idx_signoffs_work_order ON signoffs (work_order_id, signed_at) WHERE work_order_id IS NOT NULL;
CREATE UNIQUE INDEX idx_signoffs_standing_checklist ON signoffs (checklist_id)
  WHERE checklist_id IS NOT NULL AND reopened_at IS NULL;
CREATE UNIQUE INDEX idx_signoffs_standing_work_order ON signoffs (work_order_id)
  WHERE work_order_id IS NOT NULL AND reopened_at IS NULL;
