-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0106: organizations and their members.
--
-- An organization is the tenant: every row of the map belongs to exactly one
-- (0107 puts it on every root). A person's account stays global — one username,
-- one password, one second factor — and belongs to organizations through
-- memberships, each with its own role, client scope, and portal flag. Those
-- three move here from `users`; the `users` columns stay, because `users`
-- cannot be rebuilt (about 25 tables reference it, the rule in
-- scripts/migrations.test.ts), and are kept equal to the default organization's
-- membership by the two mirror triggers below until no reader is left on them.
-- Nothing in the Worker reads them any more.
--
-- The default organization holds the installation's existing data. Its id is
-- fixed (DEFAULT_ORGANIZATION_ID in shared/constants.ts) so the mirror
-- triggers, the first sign-in that seeds the owner, and the production
-- rehearsal can all name it. Every existing account becomes a member of it with
-- the role, scope, and portal flag it has today; the configured owner stays its
-- owner.
--
-- A membership is stored the way `users` stores a role (0063): the staff role
-- in `role`, and a client's portal sign-in as `role = 'user', portal = 1`, so
-- worker/db/users.ts reads and writes both the same way. One owner per
-- organization is a unique index, as `idx_users_owner` was for the
-- installation. A portal membership must be limited to a client, as 0063 holds
-- for `users`, and a client some membership is limited to cannot be deleted, as
-- 0056 holds for `users`: a delete must never widen an account.
--
-- A session now opens into one organization (`sessions.organization_id`, the
-- first membership by default): existing sessions are filed under the default
-- organization, and a new one must name an organization its account belongs to.

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Lower-case letters, digits, and dashes: what a URL or an email may carry.
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 60 AND slug NOT GLOB '*[^a-z0-9-]*'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_organizations_slug ON organizations (slug);

INSERT INTO organizations (id, name, slug, created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Default organization',
  'default',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

CREATE TABLE memberships (
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
  -- The one client of this organization the member is limited to, or NULL.
  client_scope TEXT REFERENCES clients (id) ON DELETE SET NULL,
  portal INTEGER NOT NULL DEFAULT 0 CHECK (portal IN (0, 1)),
  -- Who brought the person in (an invitation); NULL for the members this
  -- migration made and once that account is gone.
  invited_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, user_id)
);

CREATE UNIQUE INDEX idx_memberships_owner ON memberships (organization_id) WHERE role = 'owner';
CREATE INDEX idx_memberships_user ON memberships (user_id, created_at);
CREATE INDEX idx_memberships_scope ON memberships (client_scope) WHERE client_scope IS NOT NULL;

INSERT INTO memberships (organization_id, user_id, role, client_scope, portal, invited_by, created_at, updated_at)
SELECT '00000000-0000-4000-8000-000000000001', id, role, client_scope, portal, NULL, created_at, updated_at
FROM users;

CREATE TRIGGER trg_memberships_portal_needs_scope_insert
BEFORE INSERT ON memberships
FOR EACH ROW
WHEN NEW.portal = 1 AND NEW.client_scope IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a portal account must be limited to a client');
END;

CREATE TRIGGER trg_memberships_portal_needs_scope_update
BEFORE UPDATE OF portal, client_scope ON memberships
FOR EACH ROW
WHEN NEW.portal = 1 AND NEW.client_scope IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a portal account must be limited to a client');
END;

CREATE TRIGGER trg_clients_keep_scoped_members
BEFORE DELETE ON clients
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM memberships WHERE client_scope = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'client is the scope of an account');
END;

-- The default organization's membership is mirrored onto the `users` columns it
-- replaced, so they stay true for the one organization they ever meant.
CREATE TRIGGER trg_memberships_mirror_default_insert
AFTER INSERT ON memberships
FOR EACH ROW
WHEN NEW.organization_id = '00000000-0000-4000-8000-000000000001'
BEGIN
  UPDATE users SET role = NEW.role, client_scope = NEW.client_scope, portal = NEW.portal
  WHERE id = NEW.user_id;
END;

CREATE TRIGGER trg_memberships_mirror_default_update
AFTER UPDATE OF role, client_scope, portal ON memberships
FOR EACH ROW
WHEN NEW.organization_id = '00000000-0000-4000-8000-000000000001'
BEGIN
  UPDATE users SET role = NEW.role, client_scope = NEW.client_scope, portal = NEW.portal
  WHERE id = NEW.user_id;
END;

ALTER TABLE sessions ADD COLUMN organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE;

UPDATE sessions SET organization_id = '00000000-0000-4000-8000-000000000001';

CREATE TRIGGER trg_sessions_organization_insert
BEFORE INSERT ON sessions
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM memberships WHERE organization_id = NEW.organization_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'a session opens into an organization its account belongs to');
END;

CREATE TRIGGER trg_sessions_organization_update
BEFORE UPDATE OF organization_id, user_id ON sessions
FOR EACH ROW
WHEN NEW.organization_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM memberships WHERE organization_id = NEW.organization_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'a session opens into an organization its account belongs to');
END;
