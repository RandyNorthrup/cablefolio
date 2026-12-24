-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0103: review dates, folders, and drafts in the knowledge base.
-- 
--
-- An article (0042) was a title and a body, listed newest edit first. Three
-- things a documentation team relies on were missing:
--
-- `review_by`: the day an article should next be read through against the
-- site, 'YYYY-MM-DD' text, NULL for an article nobody has set one on. A
-- published article past it is a "Needs attention" row (worker/db/overview.ts).
--
-- `article_reviews`: who read it through and when ("Mark reviewed"), one row
-- per review, with the review-by date the reviewer set for next time and an
-- optional note. The reviewer's account id is kept for joins and their name
-- copied so the row still reads once the account is gone, as an article's
-- author is. A review goes with its article.
--
-- `folder`: the folder an article is filed in, '' for none. One level is all
-- a client's or a property's knowledge base needs, so the folder is a name on
-- the article rather than a table of its own: a folder exists while an
-- article is in it, and moving an article is changing the name.
--
-- `draft`: 1 while an article is a draft. A draft is read by its author and
-- the managers only: it stays out of the Docs list, search, relationships,
-- and "Needs attention" for everyone else (worker/routes/articles.ts). Every
-- existing article was readable by everyone, so every one is published (0).
--
-- No table is rebuilt and nothing referenced is dropped.

ALTER TABLE articles ADD COLUMN folder TEXT NOT NULL DEFAULT '' CHECK (length(folder) <= 80);
ALTER TABLE articles ADD COLUMN review_by TEXT;
ALTER TABLE articles ADD COLUMN draft INTEGER NOT NULL DEFAULT 0 CHECK (draft IN (0, 1));

CREATE TABLE article_reviews (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL,
  -- The review-by date the reviewer set for next time; NULL for none.
  next_review_by TEXT,
  -- ARTICLE_REVIEW_NOTE_MAX_LENGTH in shared/constants.ts.
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500)
);

CREATE INDEX idx_article_reviews_article ON article_reviews (article_id, reviewed_at);
