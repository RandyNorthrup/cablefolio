-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0109: invitations, and the organization's plan.
--
-- An invitation asks one address to join one organization with a role and, for
-- a limited account or a client's portal sign-in, the client it is limited to.
-- The link carries a random token; only its SHA-256 is kept, as for a password
-- reset. An invitation is open until it is accepted or revoked (a resend
-- replaces the token and the date); one address has at most one open invitation
-- to an organization. The client it is limited to must be the organization's
-- own, and removing that client removes the invitation: an invitation must
-- never outlive its limit and turn into an unlimited one.
--
-- The plan columns: `plan_tier` is the tier the organization is on, and NULL
-- for the installation's own organization (the default one, and any self-hosted
-- install), which has no tier, no seat cap, and every feature — what `main` is.
-- A sign-up starts on the trial tier with `trial_ends_at` set; S3 (billing)
-- adds the subscription beside them. `trust_provider_mfa` is the organization's
-- choice to accept a Google or Microsoft sign-in without asking for its own
-- second factor (off by default; a Business setting).

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (
    length(email) BETWEEN 3 AND 254 AND email = lower(trim(email)) AND instr(email, '@') > 1
  ),
  role TEXT NOT NULL CHECK (role IN ('admin', 'user', 'client')),
  client_scope TEXT REFERENCES clients (id) ON DELETE CASCADE,
  invited_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  invited_by_username TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (role <> 'client' OR client_scope IS NOT NULL)
);

CREATE INDEX idx_invitations_organization ON invitations (organization_id, created_at);
CREATE UNIQUE INDEX idx_invitations_open ON invitations (organization_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TRIGGER trg_invitations_scope_insert
BEFORE INSERT ON invitations
FOR EACH ROW
WHEN NEW.client_scope IS NOT NULL
  AND (SELECT organization_id FROM clients WHERE id = NEW.client_scope) IS NOT NEW.organization_id
BEGIN
  SELECT RAISE(ABORT, 'an invitation is limited to a client of its own organization');
END;

CREATE TRIGGER trg_invitations_scope_update
BEFORE UPDATE OF client_scope, organization_id ON invitations
FOR EACH ROW
WHEN NEW.client_scope IS NOT NULL
  AND (SELECT organization_id FROM clients WHERE id = NEW.client_scope) IS NOT NEW.organization_id
BEGIN
  SELECT RAISE(ABORT, 'an invitation is limited to a client of its own organization');
END;

ALTER TABLE organizations ADD COLUMN plan_tier TEXT
  CHECK (plan_tier IS NULL OR plan_tier IN ('starter', 'pro', 'business'));
ALTER TABLE organizations ADD COLUMN trial_ends_at TEXT;
ALTER TABLE organizations ADD COLUMN trust_provider_mfa INTEGER NOT NULL DEFAULT 0
  CHECK (trust_provider_mfa IN (0, 1));
