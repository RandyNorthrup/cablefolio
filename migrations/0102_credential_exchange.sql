-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0102: secure credential exchange.
--
-- Two ways to move one login between Project Map and someone outside it,
-- neither of which ever puts a plaintext in the database.
--
-- `secret_links`: a one-time link that shows ONE stored login — a client
-- vault entry (`client_credentials`, 0043) or a device's admin login
-- (`item_credentials`, 0018) — to whoever opens it, once. The link points at
-- the login rather than holding a copy, so nothing secret is stored here at
-- all: the reveal opens the source's own sealed value. The token is minted
-- exactly as a share link's (0036): `token_hash` is the SHA-256 hex of a
-- 256-bit secret that exists only in the URL, `prefix` its first characters
-- for lists and audit rows. A link ends in one of three ways, each a column:
-- `viewed_at` (shown once and spent), `revoked_at` (a manager took it back),
-- or `expired_at` (the scheduled sweep found it past `expires_at` unopened
-- and recorded that in the audit log). The route caps `expires_at` at
-- SECRET_LINK_MAX_DAYS (7) days from creation.
--
-- `source_type`/`source_id` name the login; there is no foreign key because
-- it is one of two tables, so the triggers below delete a login's links with
-- it — a link to a login that is gone has nothing left to show. The link
-- names its client (`client_id`, CASCADE) so the per-client scope places it
-- and a deleted client takes its links along. `created_by` is SET NULL with
-- the username copied beside it, as share links keep theirs.
--
-- `credential_requests`: a manager asks a client's portal account for a
-- login ("ISP admin login"). The client's answer is sealed under
-- CREDENTIAL_KEY the moment it arrives and filed in the vault as an entry
-- whose new `review` column is 'submitted'; a manager accepts it (the entry
-- becomes an ordinary one, `review` 'accepted') or rejects it (the entry is
-- deleted). `vault_entry_id` is SET NULL so a rejected answer leaves the
-- request as the record that it was asked for, answered, and refused.
-- Every existing vault entry is 'accepted' by the column's default.
--
-- Columns and tables are added, never rebuilt, so the rebuild rule
-- (scripts/migrations.test.ts) does not apply.

CREATE TABLE secret_links (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('vault', 'item')),
  source_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  -- SHARE_LABEL_MAX_LENGTH in shared/constants.ts; the schema refuses more first.
  label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  viewed_at TEXT,
  revoked_at TEXT,
  expired_at TEXT
);

CREATE INDEX idx_secret_links_client ON secret_links (client_id, created_at);
CREATE INDEX idx_secret_links_source ON secret_links (source_type, source_id);

CREATE TRIGGER secret_links_follow_vault AFTER DELETE ON client_credentials
BEGIN
  DELETE FROM secret_links WHERE source_type = 'vault' AND source_id = OLD.id;
END;

CREATE TRIGGER secret_links_follow_device AFTER DELETE ON item_credentials
BEGIN
  DELETE FROM secret_links WHERE source_type = 'item' AND source_id = OLD.item_id;
END;

ALTER TABLE client_credentials ADD COLUMN review TEXT NOT NULL DEFAULT 'accepted'
  CHECK (review IN ('accepted', 'submitted'));

CREATE TABLE credential_requests (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- VAULT_LABEL_MAX_LENGTH; the answer is filed in the vault under this label.
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  category TEXT NOT NULL CHECK (
    category IN ('isp', 'registrar', 'dns', 'm365', 'camera_cloud', 'other')
  ),
  -- CREDENTIAL_REQUEST_MESSAGE_MAX_LENGTH.
  message TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  state TEXT NOT NULL DEFAULT 'open' CHECK (
    state IN ('open', 'submitted', 'accepted', 'rejected', 'cancelled')
  ),
  vault_entry_id TEXT REFERENCES client_credentials (id) ON DELETE SET NULL,
  requested_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  requested_by_username TEXT NOT NULL DEFAULT '',
  requested_at TEXT NOT NULL,
  submitted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  submitted_by_username TEXT NOT NULL DEFAULT '',
  submitted_at TEXT,
  decided_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  decided_by_username TEXT NOT NULL DEFAULT '',
  decided_at TEXT
);

CREATE INDEX idx_credential_requests_client ON credential_requests (client_id, requested_at);
