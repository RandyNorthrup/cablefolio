-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Per-organization envelope encryption keys. Each organization gets a 256-bit
-- data encryption key (DEK) wrapped under the platform CREDENTIAL_KEY
-- (key-encryption key). `previous_key_sealed` holds the prior wrapped DEK while
-- a per-organization rotation is in flight so a Worker crash mid-rotation never
-- strands rows sealed under either version.
CREATE TABLE organization_keys (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  key_sealed TEXT NOT NULL,
  previous_key_sealed TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  rotated_at TEXT NOT NULL
);

-- Crypto-shredding marker and scheduled organization deletion lifecycle (notice
-- and waiting period before R2 purge and row removal).
ALTER TABLE organizations ADD COLUMN key_shredded_at TEXT;
ALTER TABLE organizations ADD COLUMN deletion_requested_at TEXT;
ALTER TABLE organizations ADD COLUMN deletion_scheduled_for TEXT;
ALTER TABLE organizations ADD COLUMN deletion_requested_by TEXT;
ALTER TABLE organizations ADD COLUMN deletion_reason TEXT;
ALTER TABLE organizations ADD COLUMN deletion_notified_at TEXT;
