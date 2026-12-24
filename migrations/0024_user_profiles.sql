-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0024: a profile for each account. An account was a username, an
-- email address, and a role; the people behind them had no name of their
-- own on screen and no face. Each account now carries a display name, a
-- job title, a phone number, and a picture. The picture's bytes live in
-- the photos bucket under a key the app generates (`avatar_key`), like a
-- photo; `avatar_updated_at` changes with every new picture so the app can
-- cache the old one forever and still show the new one at once.

ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN avatar_key TEXT;
ALTER TABLE users ADD COLUMN avatar_updated_at TEXT;
