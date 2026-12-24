-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0043: the client credential vault, and a per-user client scope.
--
-- `client_credentials`: passwords that belong to a client rather than a device
-- — the ISP portal, the registrar, DNS, the Microsoft 365 admin, the camera
-- cloud. Each row is one entry: a label, a category, a username in the clear,
-- and one AES-256-GCM sealed JSON value (password, TOTP seed, notes) under
-- CREDENTIAL_KEY with the row's own id bound in as associated data
-- (worker/crypto/aead.ts), exactly the format device credentials (0018) and
-- property access codes (0030) use. A client has many entries, so unlike those
-- two tables the primary key is the entry's own id and the client is a foreign
-- key; the row goes with its client on the cascade. `updated_by` is a bare id,
-- so an account's removal does not touch the row. The database never holds a
-- plaintext, and no response but the reveal ever carries the sealed value or
-- its plaintext.
--
-- `users.client_scope` (groundwork): a non-null value limits an account to one
-- client. Owner, admin, and user accounts are unscoped (null) by default. ON
-- DELETE SET NULL, so removing a client leaves the accounts that were scoped to
-- it in place, simply unscoped again. The column is added, never a table
-- dropped, so the rebuild rule (scripts/migrations.test.ts) does not apply.

CREATE TABLE client_credentials (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  category TEXT NOT NULL CHECK (
    category IN ('isp', 'registrar', 'dns', 'm365', 'camera_cloud', 'other')
  ),
  username TEXT NOT NULL DEFAULT '',
  sealed TEXT NOT NULL CHECK (length(sealed) > 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_client_credentials_client ON client_credentials (client_id, label);

ALTER TABLE users ADD COLUMN client_scope TEXT REFERENCES clients (id) ON DELETE SET NULL;
