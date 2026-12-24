// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { renderArticleHtml } from '../../shared/article-body.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, articleChanges } from '../../shared/history.ts';
import { DEFAULT_LOCALE, isRtlLocale } from '../../shared/i18n/core.ts';
import { canReadDraft } from '../../shared/roles.ts';
import {
  type Article,
  articleInputSchema,
  articlePatchSchema,
  articleReviewInputSchema,
} from '../../shared/schemas/article.ts';
import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticleReviews,
  listArticles,
  recordArticleReview,
  updateArticle,
} from '../db/articles.ts';
import { forbidden, notFound } from '../http/errors.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { PDF_QUOTA, perAccountQuota } from '../http/quota.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { escapeHtml } from '../report/escape.ts';
import { messagePage, REPORT_CSP } from '../report/page.ts';
import { renderPdf } from '../report/pdf.ts';
import { clientOrPropertyFromParams, logChange, rowHistoryNode } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// The knowledge base:
//   GET    /api/{clients,properties}/:id/articles   the node's articles, newest edit first
//   POST   /api/{clients,properties}/:id/articles   { title, body, template } → { article }
//   GET    /api/articles/:id                         one article, with its ETag
//   PATCH  /api/articles/:id                         title, body, template, folder,
//                                                    reviewBy, draft
//   DELETE /api/articles/:id
//   GET    /api/articles/:id/pdf                     the article as a PDF
//   GET    /api/articles/:id/reviews                 who marked it reviewed, newest first
//   POST   /api/articles/:id/reviews                 { nextReviewBy, note } → { article, review }
// A client-level article has no property; a property's article names it. Every
// write is a change-history entry on the node (the client or the property), so
// the knowledge base's edits read from the node and its ancestors like any
// other change. The body is Markdown; it is escaped exactly as the report
// escapes everything before it becomes the PDF's HTML.
//
// A draft is read by its author and the managers only: the list leaves it out
// for anyone else, and every route by id answers anyone else with the 404 a
// missing article gets, so a draft cannot be told from nothing. Marking an
// article reviewed logs who and when in its review history, sets the review-by
// date for next time, and is a change-history entry like an edit.

export const articleRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties}/:id/articles';

/** The PDF page's margin, in millimeters. */
const PDF_MARGIN = 24;
/** How much of the title the PDF's file name keeps as a slug. */
const PDF_SLUG_MAX_LENGTH = 60;

articleRoutes.get(NODE_PATH, async (c) => {
  const node = await clientOrPropertyFromParams(c);
  return c.json({
    articles: await listArticles(c.env.DB, node.type, node.id, c.get('user')),
  });
});

articleRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, articleInputSchema);
  const node = await clientOrPropertyFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getArticle(c.env.DB, at), {
    clientId: node.clientId,
    propertyId: node.propertyId,
    userId: c.get('user').id,
  });
  if (replay !== null) {
    return c.json({ article: replay });
  }
  const user = c.get('user');
  const article = await createArticle(
    c.env.DB,
    node.clientId,
    node.propertyId,
    input,
    { userId: user.id, username: user.username, displayName: user.displayName },
    given ?? undefined,
  );
  await logChange(c, {
    action: 'article_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: article.title,
  });
  return c.json({ article }, HTTP_STATUS.CREATED);
});

/** The article the route names, or a 404 — for a draft someone else may not read, too. */
async function articleOr404(c: Context<AppEnv>): Promise<Article> {
  const article = await getArticle(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (article === null || (article.draft && !canReadDraft(c.get('user'), article.userId))) {
    throw notFound('Article');
  }
  return article;
}

articleRoutes.get('/articles/:id', async (c) => {
  const article = await articleOr404(c);
  setEtag(c, article.updatedAt);
  return c.json({ article });
});

articleRoutes.patch('/articles/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, articlePatchSchema);
  const existing = await articleOr404(c);
  // Making an article a draft, or publishing one, is its author's call or a
  // manager's: anyone else could otherwise hide a colleague's article from
  // everyone, themselves included.
  if (
    patch.draft !== undefined &&
    patch.draft !== existing.draft &&
    !canReadDraft(c.get('user'), existing.userId)
  ) {
    throw forbidden('Only its author or a manager can make an article a draft or publish it');
  }
  const article = await orStale(
    await updateArticle(c.env.DB, id, patch, ifMatch(c)),
    async () => await getArticle(c.env.DB, id),
  );
  const fields = articleChanges(
    {
      title: existing.title,
      body: existing.body,
      template: existing.template,
      folder: existing.folder,
      reviewBy: existing.reviewBy,
      draft: existing.draft,
    },
    patch,
  );
  if (fields.length > 0) {
    const node = rowHistoryNode(article);
    await logChange(c, {
      action: 'article_edited',
      type: node.type,
      id: node.id,
      summary: `${article.title}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ article });
});

articleRoutes.delete('/articles/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await articleOr404(c);
  await assertFreshBefore(c, async () => await getArticle(c.env.DB, id));
  const article = await deleteArticle(c.env.DB, id);
  if (article === null) {
    throw notFound('Article');
  }
  const node = rowHistoryNode(article);
  await logChange(c, {
    action: 'article_removed',
    type: node.type,
    id: node.id,
    summary: article.title,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

articleRoutes.get('/articles/:id/reviews', async (c) => {
  const article = await articleOr404(c);
  return c.json({ reviews: await listArticleReviews(c.env.DB, article.id) });
});

articleRoutes.post('/articles/:id/reviews', async (c) => {
  const input = await parseJsonBody(c, articleReviewInputSchema);
  const article = await articleOr404(c);
  const user = c.get('user');
  const reviewed = await recordArticleReview(c.env.DB, article.id, input, {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
  });
  if (reviewed === null) {
    throw notFound('Article');
  }
  const node = rowHistoryNode(article);
  await logChange(c, {
    action: 'article_reviewed',
    type: node.type,
    id: node.id,
    summary:
      input.nextReviewBy === null
        ? article.title
        : `${article.title}: next review by ${input.nextReviewBy}`,
  });
  return c.json(reviewed, HTTP_STATUS.CREATED);
});

/** The article as a self-contained HTML document, styles inline, no scripts, no network. */
function articleDocument(
  article: Article,
  appName: string,
  locale: string = DEFAULT_LOCALE,
): string {
  const when = new Date(article.updatedAt).toISOString().slice(0, 'YYYY-MM-DD'.length);
  const author = article.username === '' ? '' : `${article.username} · `;
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  // Every interpolated value is escaped: the title, author, app name, and date
  // through escapeHtml, and the body through renderArticleHtml, which passes
  // every text run through escapeHtml and emits only a fixed set of tags
  // (shared/article-body.ts). No user data reaches the HTML unescaped, so
  // semgrep's raw-html-format heuristic is a false positive here.
  // nosemgrep: javascript.express.security.injection.raw-html-format.raw-html-format
  return `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(article.title)}</title><style>@page{margin:${String(PDF_MARGIN)}mm}body{font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c2430;margin:0}h1{font-size:1.6rem;margin:0 0 .25rem}.meta{color:#5b6472;font-size:.85rem;margin:0 0 1.5rem}h2{font-size:1.25rem;margin:1.5rem 0 .5rem}h3{font-size:1.05rem;margin:1.2rem 0 .4rem}p{margin:.6rem 0}ul,ol{margin:.6rem 0;padding-inline-start:1.5rem}blockquote{margin:.6rem 0;padding-inline-start:1rem;border-inline-start:3px solid #cbd5e1;color:#475569}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#f1f5f9;padding:.1em .3em;border-radius:3px}pre{background:#f1f5f9;padding:.75rem 1rem;border-radius:6px;overflow:auto}pre code{background:none;padding:0}</style></head><body><h1>${escapeHtml(article.title)}</h1><p class="meta">${escapeHtml(author)}${escapeHtml(appName)} · ${escapeHtml(when)}</p>${renderArticleHtml(article.body, escapeHtml)}</body></html>`;
}

function wantsHtml(c: Context<AppEnv>): boolean {
  return (c.req.header('Accept') ?? '').includes('text/html');
}

/** A file name for the download: the title slugged, dated the day it was made. */
function pdfFileName(article: Article): string {
  const slug = article.title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, PDF_SLUG_MAX_LENGTH);
  const day = new Date(article.updatedAt).toISOString().slice(0, 'YYYY-MM-DD'.length);
  return `${slug === '' ? 'article' : slug}-${day}.pdf`;
}

articleRoutes.use('/articles/:id/pdf', perAccountQuota(PDF_QUOTA));

articleRoutes.get('/articles/:id/pdf', async (c) => {
  const article = await articleOr404(c);
  const outcome = await renderPdf(
    c.env.BROWSER,
    articleDocument(article, c.env.APP_NAME, c.get('locale')),
  );
  if (outcome.ok) {
    return c.body(outcome.pdf, HTTP_STATUS.OK, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pdfFileName(article)}"`,
    });
  }
  const status = outcome.status as ContentfulStatusCode;
  if (wantsHtml(c)) {
    c.header('Content-Security-Policy', REPORT_CSP);
    return c.html(
      messagePage('PDF not available', `<p>${escapeHtml(outcome.message)}</p>`),
      status,
    );
  }
  return c.json({ error: outcome.code, message: outcome.message }, status);
});
