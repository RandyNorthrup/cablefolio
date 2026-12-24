-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Recorded, time-limited support grants. The platform operator sees only
-- organization metadata and aggregate usage counts unless the organization's
-- owner or admin creates an active, unrevoked, unexpired grant here with a
-- stated reason. Every operator view under a grant is recorded in the
-- organization's own audit log.
CREATE TABLE support_grants (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  granted_by_username TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  revoked_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_support_grants_org ON support_grants (organization_id, created_at DESC);
CREATE INDEX idx_support_grants_active ON support_grants (organization_id, expires_at)
  WHERE revoked_at IS NULL;

-- Allow per-domain sign-up rate-limit rows in `login_attempts` without an
-- organization id, matching `signup` (migration 0108).
DROP TRIGGER trg_login_attempts_quota_organization;

CREATE TRIGGER trg_login_attempts_quota_organization
BEFORE INSERT ON login_attempts
FOR EACH ROW
WHEN NEW.organization_id IS NULL
  AND NEW.kind NOT IN (
    'login',
    'reset_request',
    'reset',
    'token',
    'share_view',
    'share_reject',
    'signup',
    'signup_domain',
    'email_token'
  )
BEGIN
  SELECT RAISE(ABORT, 'a quota row belongs to an organization');
END;
