-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0022: a second factor at sign-in. An account may enroll an
-- authenticator app (TOTP, RFC 6238); from then on a password alone opens a
-- short challenge, not a session, until a code from the app or one of the
-- account's recovery codes is presented.
--
-- `user_mfa` holds the shared secret sealed with AES-256-GCM under the Worker's
-- CREDENTIAL_KEY (worker/crypto/aead.ts, the user id as associated data): the
-- database never holds it in the clear, and without the key the feature is off
-- rather than degraded. `enabled_at` is NULL while enrollment is pending
-- (secret issued, first code not yet seen). `last_step` is the last time step a
-- code was accepted for, so the same code cannot be replayed within its window.
--
-- `mfa_recovery_codes` are the one-time codes shown once at enrollment. They
-- are sealed too, not hashed: at 40 bits each, a hash would fall to an offline
-- search if the table leaked, and the sealed form holds nothing without the
-- key. A used code keeps its row with `used_at` set so the account can see how
-- many remain.

CREATE TABLE user_mfa (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  secret_sealed TEXT NOT NULL CHECK (length(secret_sealed) > 0),
  enabled_at TEXT,
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE mfa_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_sealed TEXT NOT NULL CHECK (length(code_sealed) > 0),
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_mfa_recovery_codes_user ON mfa_recovery_codes (user_id);
