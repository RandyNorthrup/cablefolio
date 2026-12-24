-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0042: a knowledge base, and things that expire.
--
-- Two documentation features the research found and Project Map lacked (K1,
-- K4). Neither touches an existing table, so there is no rebuild and nothing
-- referenced is dropped (the rule in scripts/migrations.test.ts).
--
-- `articles`: a client's (or a property's) knowledge base. Each article is a
-- title and a Markdown body, started from a template or blank, with the
-- author copied onto the row (the account id for a join; the username and
-- display name copied so it still reads once the account is gone, like a
-- note). It belongs to a client by foreign key, and optionally to one of that
-- client's properties: a client-level article has a null property_id, a
-- property one names it. Both keys cascade, so deleting a client removes its
-- articles, and deleting a property removes the ones filed under it. The body
-- is Markdown text, never HTML (shared/article-body.ts), so nothing stored
-- here is markup until the renderer escapes it.
--
-- `records`: things with a renewal date that are not devices — an SSL
-- certificate, a domain, a license, a support contract, a warranty. Each
-- belongs to a client, carries when it expires (an ISO date) and a note on how
-- it is renewed, and feeds the "Needs attention" lists (worker/db/overview.ts):
-- expiring within the horizon, and already expired.

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- Null for a client-level article; the property's id for a property one.
  property_id TEXT REFERENCES properties (id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  -- Markdown body; ARTICLE_BODY_MAX_LENGTH in shared/constants.ts.
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 50000),
  -- The key of the template it began as ('' for a blank one); ARTICLE_TEMPLATE_MAX_LENGTH.
  template TEXT NOT NULL DEFAULT '' CHECK (length(template) <= 40),
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_articles_client ON articles (client_id, property_id, updated_at);

CREATE TABLE records (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- One of shared/schemas/record.ts RECORD_KINDS.
  kind TEXT NOT NULL CHECK (kind IN ('ssl_certificate', 'domain', 'licence', 'contract', 'warranty', 'other')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- The record's own identifier (a serial, a fingerprint, an order number); RECORD_IDENTIFIER_MAX_LENGTH.
  identifier TEXT NOT NULL DEFAULT '' CHECK (length(identifier) <= 200),
  -- When it expires, 'YYYY-MM-DD'; the schema validates the day, this bounds the shape.
  expires_on TEXT NOT NULL CHECK (length(expires_on) = 10),
  -- How it is renewed; RECORD_NOTES_MAX_LENGTH.
  renewal_notes TEXT NOT NULL DEFAULT '' CHECK (length(renewal_notes) <= 2000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_records_client ON records (client_id, expires_on);
CREATE INDEX idx_records_expiry ON records (expires_on);
