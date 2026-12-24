// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { canManageUsers, type Actor } from '../../shared/roles.ts';
import {
  type Article,
  type ArticleInput,
  type ArticlePatch,
  type ArticleReview,
  type ArticleReviewInput,
  type ArticleSummary,
} from '../../shared/schemas/article.ts';
import { newId } from './ids.ts';
import { buildUpdate, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The articles table: one row per knowledge-base page. An article belongs to a
// client, and optionally to one of that client's properties; the client-level
// "Docs" list reads the ones with no property, a property's list reads its
// own. The author's account is copied onto the row (like a note) so the row
// still reads once the account is gone. Cascade is by foreign key — deleting a
// client or a property takes its articles with it (migration 0042) — so there
// is no delete-under helper here.
//
// Since migration 0103 an article is filed in a folder (a name on the row),
// carries a review-by date, and may be a draft, which only its author and the
// managers read; `article_reviews` logs each "Mark reviewed", and the newest of
// them is read onto the row as when it was last reviewed and by whom.

interface ArticleRow {
  id: string;
  client_id: string;
  property_id: string | null;
  title: string;
  body: string;
  template: string;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
  folder: string;
  review_by: string | null;
  draft: number;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

interface ReviewRow {
  id: string;
  article_id: string;
  user_id: string | null;
  username: string;
  display_name: string;
  reviewed_at: string;
  next_review_by: string | null;
  note: string;
}

/** The newest review of the article in the row being read, one column of it. */
function latestReview(column: string): string {
  return `(SELECT ${column} FROM article_reviews r WHERE r.article_id = articles.id
    ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1)`;
}

/** When it was last reviewed, and by the name the reviewer went by. */
const REVIEW_COLUMNS = `${latestReview('r.reviewed_at')} AS reviewed_at,
  ${latestReview("CASE WHEN r.display_name = '' THEN r.username ELSE r.display_name END")} AS reviewed_by`;
const OWN_COLUMNS =
  'id, client_id, property_id, title, template, user_id, username, display_name, created_at, updated_at, folder, review_by, draft';
const COLUMNS = `${OWN_COLUMNS}, body, ${REVIEW_COLUMNS}`;
const SUMMARY_COLUMNS = `${OWN_COLUMNS}, ${REVIEW_COLUMNS}`;
const INSERT_COLUMNS =
  'id, client_id, property_id, title, body, template, user_id, username, display_name, created_at, updated_at, folder, review_by, draft';
const ORDER = 'ORDER BY updated_at DESC, id';
const PATCH_COLUMNS = {
  title: 'title',
  body: 'body',
  template: 'template',
  folder: 'folder',
  reviewBy: 'review_by',
  draft: 'draft',
} as const;
const REVIEW_ROW_COLUMNS =
  'id, article_id, user_id, username, display_name, reviewed_at, next_review_by, note';

/** Who wrote (or last touched) an article, copied onto the row. */
export interface ArticleAuthor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

/**
 * Which articles a reader may see, as SQL over the `articles` columns: every
 * published one, and a draft only when it is the reader's own — unless the
 * reader is a manager, who reads them all. `manager` and `user` are the
 * placeholders the caller binds `draftParams` to, so the rule has one spelling
 * wherever articles are read for a person.
 */
export function readableArticle(manager: string, user: string): string {
  return `(draft = 0 OR ${manager} = 1 OR user_id = ${user})`;
}

/** The values `readableArticle`'s two placeholders take, in its order. */
export function draftParams(reader: Actor): readonly [number, string] {
  return [canManageUsers(reader.role) ? 1 : 0, reader.id];
}

function toSummary(row: Omit<ArticleRow, 'body'>): ArticleSummary {
  return {
    id: row.id,
    clientId: row.client_id,
    propertyId: row.property_id,
    title: row.title,
    template: row.template,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    folder: row.folder,
    reviewBy: row.review_by,
    draft: row.draft === 1,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by ?? '',
  };
}

function toArticle(row: ArticleRow): Article {
  return { ...toSummary(row), body: row.body };
}

function toReview(row: ReviewRow): ArticleReview {
  return {
    id: row.id,
    articleId: row.article_id,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    reviewedAt: row.reviewed_at,
    nextReviewBy: row.next_review_by,
    note: row.note,
  };
}

/**
 * A node's articles as `reader` may see them, newest edit first. A client's
 * list is the articles filed under it with no property; a property's list is
 * the articles filed under that property. Another account's draft is left out
 * unless the reader is a manager.
 */
export async function listArticles(
  db: D1Database,
  nodeType: 'client' | 'property',
  nodeId: string,
  reader: Actor,
): Promise<ArticleSummary[]> {
  const where =
    nodeType === 'client' ? 'client_id = ?1 AND property_id IS NULL' : 'property_id = ?1';
  const rows = await selectAll<Omit<ArticleRow, 'body'>>(
    db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM articles
         WHERE ${where} AND ${readableArticle('?2', '?3')} ${ORDER}`,
      )
      .bind(nodeId, ...draftParams(reader)),
  );
  return rows.map((row) => toSummary(row));
}

export async function getArticle(db: D1Database, id: string): Promise<Article | null> {
  const row = await selectOne<ArticleRow>(
    db.prepare(`SELECT ${COLUMNS} FROM articles WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toArticle(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createArticle(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  input: ArticleInput,
  author: ArticleAuthor,
  articleId: string = newId(),
): Promise<Article> {
  const id = articleId;
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO articles (${INSERT_COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12, ?13)`,
    )
    .bind(
      id,
      clientId,
      propertyId,
      input.title,
      input.body,
      input.template,
      author.userId,
      author.username,
      author.displayName,
      now,
      input.folder,
      input.reviewBy,
      input.draft ? 1 : 0,
    )
    .run();
  return {
    id,
    clientId,
    propertyId,
    title: input.title,
    body: input.body,
    template: input.template,
    userId: author.userId,
    username: author.username,
    displayName: author.displayName,
    createdAt: now,
    updatedAt: now,
    folder: input.folder,
    reviewBy: input.reviewBy,
    draft: input.draft,
    reviewedAt: null,
    reviewedBy: '',
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateArticle(
  db: D1Database,
  id: string,
  patch: ArticlePatch,
  ifMatch: string | null = null,
): Promise<Article | null> {
  const existing = await getArticle(db, id);
  if (existing === null) {
    return null;
  }
  // The draft flag is stored as 0 or 1, as every flag is.
  const stored =
    patch.draft === undefined ? { ...patch } : { ...patch, draft: patch.draft ? 1 : 0 };
  const { assignments, where, values } = buildUpdate(stored, PATCH_COLUMNS, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE articles SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0 ? await getArticle(db, id) : null;
}

/** Remove one article; the row as it was, or null when there was none. */
export async function deleteArticle(db: D1Database, id: string): Promise<Article | null> {
  const article = await getArticle(db, id);
  if (article === null) {
    return null;
  }
  await db.prepare('DELETE FROM articles WHERE id = ?1').bind(id).run();
  return article;
}

/**
 * "Mark reviewed": log who read the article through and when, and set its
 * review-by date to the one the reviewer chose for next time (null clears it).
 * Both writes are one batch, so the log and the date never disagree. Null when
 * the article has gone.
 */
export async function recordArticleReview(
  db: D1Database,
  articleId: string,
  input: ArticleReviewInput,
  reviewer: ArticleAuthor,
  reviewId: string = newId(),
): Promise<{ readonly article: Article; readonly review: ArticleReview } | null> {
  const now = nowIso();
  const [, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO article_reviews (${REVIEW_ROW_COLUMNS})
         SELECT ?1, id, ?2, ?3, ?4, ?5, ?6, ?7 FROM articles WHERE id = ?8`,
      )
      .bind(
        reviewId,
        reviewer.userId,
        reviewer.username,
        reviewer.displayName,
        now,
        input.nextReviewBy,
        input.note,
        articleId,
      ),
    db
      .prepare('UPDATE articles SET review_by = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(input.nextReviewBy, now, articleId),
  ]);
  const article = updated?.meta.changes === 0 ? null : await getArticle(db, articleId);
  if (article === null) {
    return null;
  }
  return {
    article,
    review: {
      id: reviewId,
      articleId,
      userId: reviewer.userId,
      username: reviewer.username,
      displayName: reviewer.displayName,
      reviewedAt: now,
      nextReviewBy: input.nextReviewBy,
      note: input.note,
    },
  };
}

/** Every review of an article, the newest first. */
export async function listArticleReviews(
  db: D1Database,
  articleId: string,
): Promise<ArticleReview[]> {
  const rows = await selectAll<ReviewRow>(
    db
      .prepare(
        `SELECT ${REVIEW_ROW_COLUMNS} FROM article_reviews WHERE article_id = ?1
         ORDER BY reviewed_at DESC, id DESC`,
      )
      .bind(articleId),
  );
  return rows.map((row) => toReview(row));
}

/**
 * The article of this title filed at this client or property (null: shared
 * at the client), whatever its case, or null; an import matches a document by it.
 */
export async function articleIdTitled(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  title: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM articles WHERE client_id = ?1 AND property_id IS ?2
           AND lower(trim(title)) = lower(trim(?3)) ORDER BY created_at, id LIMIT 1`,
      )
      .bind(clientId, propertyId, title),
  );
  return row?.id ?? null;
}
