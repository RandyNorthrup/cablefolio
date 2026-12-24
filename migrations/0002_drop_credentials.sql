-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0002: device credentials are not stored in this app (until
-- migration 0018 brings them back, sealed). The credentials table and the audit
-- log that existed only to record credential reveals are dropped; both were
-- empty in production. Login rate limiting keeps its own table.

DROP TABLE credentials;
DROP TABLE audit_log;
