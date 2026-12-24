-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0108: who a person is.
--
-- `user_emails` is the address a person signs in with: one per account,
-- case-folded, unique across the service, and verified once its mailbox has
-- answered a link (or a provider has vouched for it). It is a table of its
-- own because `users.email` cannot gain a unique constraint without a
-- rebuild (about 25 tables reference `users`; scripts/migrations.test.ts) and
-- existing rows may share '' or an address. `users.email` stays the address
-- the API shows and a reset goes to; the repository (worker/db/user-emails.ts)
-- writes both together.
--
-- The back-fill claims every existing account's address, unverified, where it
-- is a plausible address and no other account has the same one in any case.
-- An address two accounts share is claimed by neither: picking one would hand
-- the sign-in to whichever came first, so both keep it on `users.email` (the
-- reset still goes there) and either may claim it later from their profile.
--
-- `email_verifications` holds the links that prove a mailbox: a sign-up waiting
-- for its link (no account exists until the link is opened, so an address
-- nobody controls never holds an account) and an existing account's new
-- address. Only the token's SHA-256 is kept, as `password_resets` keeps its own.
--
-- `user_identities` is a Google or Microsoft sign-in linked to an account: the
-- provider's stable subject (Google's `sub`, Microsoft's `tid:oid`), one per
-- provider per account. `oidc_used_states` remembers each sign-in's `state`
-- once its callback has run, so the same answer cannot be replayed while its
-- cookie lasts.

CREATE TABLE user_emails (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (
    length(email) BETWEEN 3 AND 254 AND email = lower(trim(email)) AND instr(email, '@') > 1
  ),
  verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_user_emails_email ON user_emails (email);

INSERT INTO user_emails (user_id, email, verified_at, created_at, updated_at)
SELECT
  id,
  lower(trim(email)),
  NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM users
WHERE length(trim(email)) BETWEEN 3 AND 254
  AND instr(trim(email), '@') > 1
  AND lower(trim(email)) IN (
    SELECT lower(trim(email)) FROM users
    WHERE trim(email) <> ''
    GROUP BY lower(trim(email))
    HAVING count(*) = 1
  );

CREATE TABLE email_verifications (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL CHECK (
    length(email) BETWEEN 3 AND 254 AND email = lower(trim(email)) AND instr(email, '@') > 1
  ),
  -- The account whose address the link proves; NULL for a sign-up, whose
  -- account the link creates from the three columns below.
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  password_hash TEXT,
  organization_name TEXT CHECK (
    organization_name IS NULL OR length(organization_name) BETWEEN 1 AND 200
  ),
  display_name TEXT NOT NULL DEFAULT '' CHECK (length(display_name) <= 100),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((user_id IS NULL) = (password_hash IS NOT NULL AND organization_name IS NOT NULL))
);

CREATE INDEX idx_email_verifications_expiry ON email_verifications (expires_at);
CREATE INDEX idx_email_verifications_user ON email_verifications (user_id)
  WHERE user_id IS NOT NULL;

CREATE TABLE user_identities (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The address the provider gave when the link was made, for the Security page.
  email TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 254),
  created_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
);

CREATE UNIQUE INDEX idx_user_identities_user ON user_identities (user_id, provider);

CREATE TABLE oidc_used_states (
  state_hash TEXT PRIMARY KEY,
  used_at TEXT NOT NULL
);

CREATE INDEX idx_oidc_used_states_used ON oidc_used_states (used_at);

-- Sign-ups and links are throttled like sign-ins: per address and per source,
-- never per organization (there is none yet), so they join the kinds a quota
-- row's organization is not required for.
DROP TRIGGER trg_login_attempts_quota_organization;

CREATE TRIGGER trg_login_attempts_quota_organization
BEFORE INSERT ON login_attempts
FOR EACH ROW
WHEN NEW.organization_id IS NULL
  AND NEW.kind NOT IN (
    'login', 'reset_request', 'reset', 'token', 'share_view', 'share_reject', 'signup', 'email_token'
  )
BEGIN
  SELECT RAISE(ABORT, 'a quota row belongs to an organization');
END;
