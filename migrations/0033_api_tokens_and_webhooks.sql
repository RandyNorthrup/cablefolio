-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0033: API tokens and webhooks. Until now the JSON API answered
-- only to the session cookie, so nothing but the app could read the map or
-- learn that it changed.
--
-- `api_tokens` gives an account bearer tokens for scripts: the secret
-- (`pm_` and 32 random bytes) is shown once at creation and only its
-- SHA-256 hex is stored, so the table leaking gives away nothing that
-- signs in; `prefix` keeps the first characters for telling tokens apart.
-- `scope` is what the token may do (read the map, or read and write it);
-- `expires_at` NULL is a token that never expires; a revoked token keeps
-- its row with `revoked_at` set so the list can show what was ended when.
-- Tokens go with their account.
--
-- `webhooks` are https URLs told about map changes and audit events. The
-- signing secret is sealed under the Worker's CREDENTIAL_KEY like a device
-- credential (the webhook id as associated data) and shown once; without
-- the key the feature is off. `events` is a JSON array of what the hook
-- subscribes to. `created_by` is copied as a username so the row outlives
-- the account. `failures` counts failed delivery attempts in a row; past
-- the limit the Worker sets `enabled` to 0 and writes an audit row.
--
-- `webhook_deliveries` is one row per event per webhook: the payload as
-- sent, how many attempts were made, the last status, when the next
-- attempt is due (NULL once delivered or given up), and the receiver's
-- last error, cut short. A scheduled handler re-attempts due rows.

CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  expires_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_api_tokens_user ON api_tokens (user_id, created_at);

CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL CHECK (length(url) BETWEEN 1 AND 500),
  events TEXT NOT NULL DEFAULT '[]',
  sealed_secret TEXT NOT NULL CHECK (length(sealed_secret) > 0),
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_delivery_at TEXT,
  last_status INTEGER,
  failures INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  status INTEGER,
  next_attempt_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL,
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_webhook_deliveries_webhook ON webhook_deliveries (webhook_id, created_at);
CREATE INDEX idx_webhook_deliveries_due ON webhook_deliveries (next_attempt_at);
