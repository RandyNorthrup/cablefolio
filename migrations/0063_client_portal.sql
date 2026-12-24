-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0063: the client portal — portal accounts and service requests.
--
-- A portal account is a client's own sign-in: it reads its one client's
-- record and raises service requests, nothing else (worker/http/portal.ts).
-- The API and the app call it the `client` role. The role column carries a
-- CHECK naming the three staff roles (0005), and SQLite cannot alter a
-- constraint in place; a rebuild of `users` would cascade through every
-- table that references it (the rule in scripts/migrations.test.ts, and
-- the reason 0056 left its column alone). So the portal flag is its own
-- column beside the stored role, and worker/db/users.ts is the one place
-- that reads `role = 'user', portal = 1` as the client role and writes it
-- back the same way.
--
-- A portal account must be limited to a client (users.client_scope, 0043):
-- an unscoped portal account would read every client, which is the widest
-- access there is. The triggers refuse such a row at the database, as 0056
-- refuses widening a scope by a delete.
--
-- A service request is what a portal account asks of the team: a title,
-- what is wrong, optionally which property; the team writes a response and
-- closes it. It belongs to the client and goes with it; a property it names
-- may go without it (the request stays, about the client). Who raised it is
-- kept as the account id for joins plus the names copied at the time, as
-- work orders keep their maker (0062).

ALTER TABLE users ADD COLUMN portal INTEGER NOT NULL DEFAULT 0 CHECK (portal IN (0, 1));

CREATE TRIGGER trg_users_portal_needs_scope_insert
BEFORE INSERT ON users
FOR EACH ROW
WHEN NEW.portal = 1 AND NEW.client_scope IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a portal account must be limited to a client');
END;

CREATE TRIGGER trg_users_portal_needs_scope_update
BEFORE UPDATE OF portal, client_scope ON users
FOR EACH ROW
WHEN NEW.portal = 1 AND NEW.client_scope IS NULL
BEGIN
  SELECT RAISE(ABORT, 'a portal account must be limited to a client');
END;

CREATE TABLE service_requests (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  property_id TEXT REFERENCES properties (id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  response TEXT NOT NULL DEFAULT '' CHECK (length(response) <= 2000),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_service_requests_client ON service_requests (client_id, created_at);
