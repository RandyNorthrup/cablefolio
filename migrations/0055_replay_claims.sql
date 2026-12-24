-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- A per-account claim precedes route execution. Pending claims retain an
-- uncertain outcome and must never expire into an automatic second write.
-- Completed replies retain the existing bounded retry window. Legacy replies
-- survive but their missing request/auth bindings prevent unsafe replay.
-- This leaf table has no incoming foreign keys; rebuilding it cannot cascade
-- into application data. The account foreign key remains enforced.
CREATE TABLE idempotency_keys_next (
  key TEXT NOT NULL CHECK (length(key) = 36),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (length(method) BETWEEN 1 AND 10),
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 500),
  request_hash TEXT CHECK (request_hash IS NULL OR length(request_hash) = 64),
  auth_context TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending', 'complete')),
  status INTEGER CHECK (status BETWEEN 100 AND 599),
  response TEXT CHECK (length(response) <= 65536),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key),
  CHECK (
    (state = 'pending' AND status IS NULL AND response IS NULL
      AND request_hash IS NOT NULL AND auth_context IS NOT NULL)
    OR (state = 'complete' AND status IS NOT NULL AND response IS NOT NULL)
  )
);

INSERT INTO idempotency_keys_next
  (key, user_id, method, path, state, status, response, created_at, expires_at)
SELECT key, user_id, method, path, 'complete', status, response, created_at, expires_at
FROM idempotency_keys;

DROP TABLE idempotency_keys;
ALTER TABLE idempotency_keys_next RENAME TO idempotency_keys;
CREATE INDEX idx_idempotency_keys_user ON idempotency_keys (user_id, created_at);
CREATE INDEX idx_idempotency_keys_expiry ON idempotency_keys (expires_at) WHERE state = 'complete';
