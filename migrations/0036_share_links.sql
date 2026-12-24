-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0036: read-only share links for one property's report.
--
-- A share link is the smallest safe shape of it: a signed-out way into the HTML
-- report of ONE property, never a client, never the JSON API, never the PDF. It
-- expires (at most SHARE_LINK_MAX_DAYS = 30 days from creation, enforced by the
-- route), a manager can revoke it, and every view and every refusal is an audit
-- row.
--
-- The secret is never stored. `token_hash` is the SHA-256 hex of it, as
-- `password_resets` (0005) keeps reset tokens, and `prefix` is the first
-- SHARE_PREFIX_LENGTH characters kept in the clear so a link can be named
-- in a list and in the audit log without naming the secret. The unique
-- index on the hash is what the share route looks a secret up by.
--
-- `created_by` is SET NULL rather than CASCADE with the username copied
-- beside it: removing the account that made a link must not silently
-- delete the link, or the client's page would stop working with no record
-- of why. The link goes with its property (CASCADE), because there is
-- nothing left to report on once the property is gone.
--
-- A revoked link keeps its row: `revoked_at` is what makes the route
-- answer 404, and the row is the evidence that it was taken back.

CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  -- SHARE_LABEL_MAX_LENGTH in shared/constants.ts; the schema refuses more first.
  label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_viewed_at TEXT,
  view_count INTEGER NOT NULL DEFAULT 0 CHECK (view_count >= 0)
);

CREATE INDEX idx_share_links_property ON share_links (property_id, created_at);
-- "Revoke every live link" (the runbook's button) and the expiry sweep both
-- ask for the links that are neither revoked nor past their date.
CREATE INDEX idx_share_links_live ON share_links (revoked_at, expires_at);
