-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0121: scheduled backup to the customer's own storage.
--
-- A manager adds one or more destinations: an S3-compatible bucket (AWS S3,
-- Cloudflare R2, or another service that speaks the S3 API) named by its
-- endpoint, region, bucket, and a key prefix, with an access key. Every night,
-- at the hour the destination names, the scheduled handler writes the full
-- export and every photo and file there as one encrypted archive
-- (worker/backup/archive.ts; the format is docs/backup-format.md).
--
-- Two values here are secrets and are only ever stored sealed under
-- CREDENTIAL_KEY (worker/crypto/aead.ts), each bound to its destination's id:
--   `secret_sealed`      the access key's secret, which signs every request;
--   `passphrase_sealed`  the passphrase the archive's key is derived from.
-- Neither is ever sent back: the API says that each is set, never what it is,
-- and replacing one is the only way to change it. Key rotation re-seals both
-- (POST /api/credentials/rotate).
--
-- `origin` is the address the destination was saved from, so the mail sent
-- when a nightly run fails can link back to the page (the scheduled handler
-- has no request to read it from).
--
-- `scheduled_on` is the UTC day of the last scheduled run that was claimed.
-- The handler runs every five minutes; it claims a destination for today by
-- setting this with a conditional UPDATE, so two overlapping ticks never both
-- start the same night's backup.
--
-- `backup_runs` keeps one row per run, scheduled or started by hand: when it
-- started and ended, how it ended, the two object keys it wrote, its size, and
-- a plain-text message. Retention reads it: after a successful run, the
-- destination's successful runs past the newest `keep` have their two objects
-- deleted and `pruned_at` stamped. Only objects a run recorded writing are
-- ever deleted, so nothing else in the bucket is touched. A run that never
-- ended (the Worker stopped part-way) is closed as failed by a later tick.
--
-- Neither table leaves in the export (worker/db/export.ts says why).

CREATE TABLE backup_destinations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- Which form defaults the manager started from: 'r2', 's3', or 'other'.
  provider TEXT NOT NULL CHECK (provider IN ('r2', 's3', 'other')),
  endpoint TEXT NOT NULL CHECK (length(endpoint) BETWEEN 9 AND 300),
  region TEXT NOT NULL CHECK (length(region) BETWEEN 1 AND 40),
  bucket TEXT NOT NULL CHECK (length(bucket) BETWEEN 3 AND 63),
  prefix TEXT NOT NULL DEFAULT '' CHECK (length(prefix) <= 200),
  access_key_id TEXT NOT NULL CHECK (length(access_key_id) BETWEEN 1 AND 128),
  secret_sealed TEXT NOT NULL,
  passphrase_sealed TEXT NOT NULL,
  keep INTEGER NOT NULL CHECK (keep BETWEEN 1 AND 90),
  hour_utc INTEGER NOT NULL CHECK (hour_utc BETWEEN 0 AND 23),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  origin TEXT NOT NULL DEFAULT '',
  scheduled_on TEXT,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_backup_destinations_name ON backup_destinations (name COLLATE NOCASE);

CREATE TABLE backup_runs (
  id TEXT PRIMARY KEY,
  destination_id TEXT NOT NULL REFERENCES backup_destinations (id) ON DELETE CASCADE,
  -- 'scheduled' by the nightly handler, 'manual' by Back up now.
  trigger TEXT NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  outcome TEXT NOT NULL CHECK (outcome IN ('running', 'succeeded', 'failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  archive_key TEXT NOT NULL DEFAULT '',
  manifest_key TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  parts INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  pruned_at TEXT,
  -- Who pressed Back up now; NULL for a scheduled run or once the account is gone.
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_backup_runs_destination ON backup_runs (destination_id, started_at DESC);
CREATE INDEX idx_backup_runs_running ON backup_runs (outcome) WHERE outcome = 'running';
