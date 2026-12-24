-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- User and organization locale plus organization currency. Uses slot 0112 in
-- the reserved saas range (0106-0119); touches only users (0001) and
-- organizations (0106), so it sorts cleanly before 0120-0123 on fresh installs
-- and applies cleanly after 0120-0123 on production cutover. BCP-47 tag shape
-- and ISO-4217 3-letter uppercase shape are checked without hard-coding a
-- closed language list so new locales add no schema migration.

ALTER TABLE users
  ADD COLUMN locale TEXT DEFAULT NULL
    CHECK (locale IS NULL OR (length(locale) BETWEEN 2 AND 35 AND locale NOT GLOB '*[^A-Za-z0-9-]*'));

ALTER TABLE organizations
  ADD COLUMN locale TEXT NOT NULL DEFAULT 'en'
    CHECK (length(locale) BETWEEN 2 AND 35 AND locale NOT GLOB '*[^A-Za-z0-9-]*');

ALTER TABLE organizations
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'
    CHECK (length(currency) = 3 AND currency NOT GLOB '*[^A-Z]*');
