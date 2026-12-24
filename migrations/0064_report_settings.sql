-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0064: report branding and section defaults.
--
-- One account-wide row, keyed like the naming scheme (0051): the company
-- name and logo the reports carry, a cover line under the title, a footer
-- line, and which sections a report includes unless a download says
-- otherwise. The logo's bytes live in the photos bucket under `logo_key`;
-- `logo_updated_at` keys the app's cache of it. `sections` is a JSON object
-- of section key to boolean; a key absent from it is on, so a section added
-- later prints until someone turns it off.

CREATE TABLE report_settings (
  id TEXT PRIMARY KEY CHECK (id = 'account'),
  company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  cover TEXT NOT NULL DEFAULT '' CHECK (length(cover) <= 500),
  footer TEXT NOT NULL DEFAULT '' CHECK (length(footer) <= 300),
  logo_key TEXT,
  logo_updated_at TEXT,
  sections TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sections)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO report_settings (id, created_at, updated_at)
VALUES ('account', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
