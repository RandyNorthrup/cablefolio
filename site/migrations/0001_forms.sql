-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- The public website's forms (cablefolio.com). Three kinds of row and one
-- rate-limit ledger; nothing else is stored about a visitor.
--
--   waitlist          one row per address that asked for early access
--   contact_messages  one row per support or contact message
--   article_feedback  one "Was this helpful?" answer: the page and yes/no,
--                     with no address, no cookie, and no identifier at all
--   rate_events       one row per form request: which form, a SHA-256 of
--                     the sender's IP address (never the address itself),
--                     and when; deleted after a day (RATE_ROW_RETENTION_SECONDS)

CREATE TABLE waitlist (
  id TEXT PRIMARY KEY,
  -- Lower-cased, so one address is one row however it was typed.
  email TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  -- The last time the address asked again; the row is otherwise unchanged.
  updated_at TEXT NOT NULL,
  -- When the owner's notification was handed to Email Service, or NULL.
  notified_at TEXT
);

CREATE TABLE contact_messages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  topic TEXT NOT NULL CHECK (topic IN ('support', 'sales', 'security', 'privacy', 'other')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notified_at TEXT
);

CREATE INDEX idx_contact_messages_created ON contact_messages (created_at);

CREATE TABLE article_feedback (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  helpful INTEGER NOT NULL CHECK (helpful IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_article_feedback_path ON article_feedback (path);

CREATE TABLE rate_events (
  form TEXT NOT NULL CHECK (form IN ('waitlist', 'contact', 'feedback')),
  source TEXT NOT NULL,
  -- Unix seconds.
  at INTEGER NOT NULL
);

CREATE INDEX idx_rate_events_lookup ON rate_events (form, source, at);
