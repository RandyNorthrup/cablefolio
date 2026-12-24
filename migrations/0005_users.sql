-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0005: accounts and roles. Until now the single login lived in the
-- AUTH_USERNAME / AUTH_PASSWORD_HASH secrets. From here on those two seed the
-- owner account on the first sign-in after this migration, and every account
-- lives in `users`:
--   owner  one per install; everything an admin can do, cannot be deleted,
--          hands the role on by transferring ownership
--   admin  manages admins and users
--   user   creates and edits everything, but cannot delete a client or a
--          property
-- `session_epoch` is bumped whenever a password changes so every session of
-- that account is signed out at once. Password resets by email are one-time
-- tokens; only a SHA-256 of the token is stored.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
  session_epoch INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_users_username ON users (lower(username));
CREATE UNIQUE INDEX idx_users_owner ON users (role) WHERE role = 'owner';

CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_password_resets_user ON password_resets (user_id);
