-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Time-limited guest contributor passes scoped to one property (SaaS Business
-- tier).
--
-- Migration numbering: `main` owns 0130-0135; `saas` allocates 0136 here so
-- D1 migration filenames never collide when merging between branches.
--
-- Each pass stores only the SHA-256 digest of its bearer secret (`token_hash`)
-- plus the short display `prefix`, mirroring `share_links` and `secret_links`.
-- A guest pass is rooted at `properties` (which reaches `clients.organization_id`
-- for multi-tenant isolation) and automatically cascades if the property is
-- permanently purged.

CREATE TABLE guest_passes (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL CHECK (length(prefix) >= 1 AND length(prefix) <= 24),
  guest_name TEXT NOT NULL CHECK (length(trim(guest_name)) >= 1 AND length(guest_name) <= 100),
  guest_email TEXT NOT NULL DEFAULT '' CHECK (length(guest_email) <= 200),
  scope_note TEXT NOT NULL DEFAULT '' CHECK (length(scope_note) <= 240),
  permissions TEXT NOT NULL CHECK (permissions IN ('photos_notes', 'capture')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  revoked_by_username TEXT NOT NULL DEFAULT '',
  last_used_at TEXT,
  contribution_count INTEGER NOT NULL DEFAULT 0 CHECK (contribution_count >= 0)
);

CREATE INDEX idx_guest_passes_property ON guest_passes (property_id, created_at DESC);
CREATE INDEX idx_guest_passes_expires ON guest_passes (expires_at);
