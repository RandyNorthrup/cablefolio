-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0056: a client that is some account's scope cannot be deleted.
--
-- `users.client_scope` (0043) was declared ON DELETE SET NULL, so removing a
-- client would leave every account limited to it unscoped — which is the
-- widest access there is, not the narrowest. An account's reach must never
-- widen as a side effect of a delete. The route refuses such a delete with a
-- 409 that counts the accounts; this trigger refuses it at the database too,
-- so no other write path (a batch, a future import, a mistaken migration)
-- can widen a scope by accident. The column and its foreign key are left as
-- they are: SQLite cannot alter a constraint in place, and a rebuild of
-- `users` would cascade through every table that references it (the rule in
-- scripts/migrations.test.ts).

CREATE TRIGGER trg_clients_keep_scoped_accounts
BEFORE DELETE ON clients
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM users WHERE client_scope = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'client is the scope of an account');
END;
