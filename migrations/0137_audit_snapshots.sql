-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Immutable, SHA-256-sealed point-in-time property snapshots and client
-- sign-offs for auditors and cyber-insurers (SaaS Business tier).
--
-- Migration numbering: `main` owns 0130-0135; `saas` allocated 0136 for
-- `guest_passes` and allocates 0137 here to guarantee zero collisions.
--
-- Each row locks the exact byte archive stored in R2 (`r2_key`, never returned
-- by the API) alongside its 64-character lower-case SHA-256 digest
-- (`archive_sha256`) and per-file SHA-256 manifest (`manifest_json`). Once a
-- client or authorized representative signs the snapshot, `signed_sha256` binds
-- the signature directly to `archive_sha256` and the Worker refuses deletion.

CREATE TABLE property_snapshots (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(trim(label)) >= 1 AND length(label) <= 120),
  purpose TEXT NOT NULL CHECK (purpose IN ('handover', 'audit', 'insurance', 'compliance', 'other')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  captured_at TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  archive_sha256 TEXT NOT NULL CHECK (length(archive_sha256) = 64),
  file_count INTEGER NOT NULL CHECK (file_count > 0),
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  signed_at TEXT,
  signer_name TEXT NOT NULL DEFAULT '',
  signer_role TEXT NOT NULL DEFAULT '',
  signer_email TEXT NOT NULL DEFAULT '',
  sign_method TEXT CHECK (sign_method IS NULL OR sign_method IN ('typed', 'drawn')),
  signature_key TEXT,
  signature_content_type TEXT,
  attestation TEXT NOT NULL DEFAULT '',
  signed_sha256 TEXT CHECK (signed_sha256 IS NULL OR length(signed_sha256) = 64),
  signed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  signed_by_username TEXT NOT NULL DEFAULT '',
  signed_via TEXT CHECK (signed_via IS NULL OR signed_via IN ('staff', 'portal')),
  CHECK ((signed_at IS NULL) = (signed_sha256 IS NULL))
);

CREATE INDEX idx_property_snapshots_property ON property_snapshots (property_id, captured_at DESC);
