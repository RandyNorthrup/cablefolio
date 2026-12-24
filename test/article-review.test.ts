// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, ARTICLE_FOLDER_MAX_LENGTH, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, addAccount, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Article, ArticleReview, ArticleSummary } from '../shared/schemas/article.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { RelationshipView } from '../shared/schemas/relationship.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

// Article review dates, folders, and drafts against the real Worker. An article
// is filed in a folder and moved by renaming it; a draft is read by its author
// and the managers alone — every other account is answered as if it did not
// exist, in the list, by id, in search, and as a relationship end — and "Mark
// reviewed" logs who read it and when, sets the next review date, and is
// history. A published article past its review date is a "Needs attention" row
// that opens the article; a draft past it is not.

const PASSWORD = 'article-review-phrase-1';
const LONG_AGO = '2020-01-31';
const NEXT_YEAR = '2099-06-30';

let owner: ApiClient;
let ownerCookie = '';
/** A plain account that writes the drafts. */
let author: ApiClient;
let authorId = '';
/** Another plain account, which must never see the author's drafts. */
let reader: ApiClient;
let site: Site;

/** Write an article as `api` under the client or property `path` names; the body and template default. */
async function addArticle(
  api: ApiClient,
  path: string,
  fields: Record<string, unknown>,
): Promise<Article> {
  const json = { body: '', template: '', ...fields };
  const created = await api<{ article: Article }>(
    `${path}/articles`,
    { method: 'POST', json },
    HTTP_STATUS.CREATED,
  );
  return created.article;
}

async function titles(api: ApiClient, path: string): Promise<string[]> {
  const { articles } = await api<{ articles: ArticleSummary[] }>(`${path}/articles`);
  return articles.map((entry) => entry.title).toSorted();
}

async function searched(api: ApiClient, query: string): Promise<string[]> {
  const { results } = await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
  return results.map((hit) => hit.matched);
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  const writer = await addAccount(owner, 'kb-author', PASSWORD);
  authorId = writer.id;
  author = apiClient(await signInAs('kb-author', PASSWORD));
  await addAccount(owner, 'kb-reader', PASSWORD);
  reader = apiClient(await signInAs('kb-reader', PASSWORD));
  site = await createSite(owner, { client: 'Knowledge Co', property: 'Knowledge HQ' });
});

describe('article folders', () => {
  it('files an article in a folder, moves it, and trims the name', async () => {
    const article = await addArticle(owner, `/api/properties/${site.property}`, {
      title: 'Reboot order',
      folder: ' Runbooks ',
    });
    expect(article).toMatchObject({ folder: 'Runbooks', draft: false, reviewBy: null });
    const { article: moved } = await owner<{ article: Article }>(`/api/articles/${article.id}`, {
      method: 'PATCH',
      json: { folder: 'Network' },
    });
    expect(moved.folder).toBe('Network');
    expect(await nodeHistory(owner, 'properties', site.property)).toContain(
      'article_edited: Reboot order: Folder',
    );
    const { article: unfiled } = await owner<{ article: Article }>(`/api/articles/${article.id}`, {
      method: 'PATCH',
      json: { folder: '' },
    });
    expect(unfiled.folder).toBe('');
  });

  it('refuses a folder name past the limit', async () => {
    const refused = await owner<{ error: string; issues: { path: string }[] }>(
      `/api/properties/${site.property}/articles`,
      {
        method: 'POST',
        json: { title: 'Too long', folder: 'f'.repeat(ARTICLE_FOLDER_MAX_LENGTH + 1) },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.error).toBe(API_ERROR.VALIDATION);
    expect(refused.issues.map((issue) => issue.path)).toEqual(['folder']);
  });
});

/** The client-level Docs list's own path. */
function clientPath(): string {
  return `/api/clients/${site.client}`;
}

/** Whether any search hit for `query` names `title`. */
async function finds(api: ApiClient, query: string, title: string): Promise<boolean> {
  const lines = await searched(api, query);
  return lines.some((line) => line.includes(title));
}

/** The overdue-review count on the dashboard. */
async function overdueCount(): Promise<number> {
  const { gaps } = await owner<Overview>('/api/overview');
  return gaps.articlesReviewOverdue;
}

describe('draft articles', () => {
  let draft: Article;

  beforeAll(async () => {
    draft = await addArticle(author, clientPath(), {
      title: 'Unfinished cutover plan',
      body: 'The zeta-draft-marker steps are not checked yet.',
      draft: true,
      reviewBy: LONG_AGO,
    });
    await addArticle(author, clientPath(), { title: 'Published guide', body: 'Readable by all.' });
  });

  it('lists a draft for its author and a manager, and for nobody else', async () => {
    expect(await titles(author, clientPath())).toEqual([
      'Published guide',
      'Unfinished cutover plan',
    ]);
    expect(await titles(owner, clientPath())).toEqual([
      'Published guide',
      'Unfinished cutover plan',
    ]);
    expect(await titles(reader, clientPath())).toEqual(['Published guide']);
  });

  it('answers anyone else as if the draft did not exist, on every route by id', async () => {
    const id = draft.id;
    await reader(`/api/articles/${id}`, {}, HTTP_STATUS.NOT_FOUND);
    await reader(
      `/api/articles/${id}`,
      { method: 'PATCH', json: { title: 'Hijacked' } },
      HTTP_STATUS.NOT_FOUND,
    );
    await reader(`/api/articles/${id}/reviews`, {}, HTTP_STATUS.NOT_FOUND);
    await reader(
      `/api/articles/${id}/reviews`,
      { method: 'POST', json: {} },
      HTTP_STATUS.NOT_FOUND,
    );
    await reader(`/api/articles/${id}/pdf`, {}, HTTP_STATUS.NOT_FOUND);
    await reader(`/api/articles/${id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    // The author and a manager still read it, untouched.
    const { article } = await author<{ article: Article }>(`/api/articles/${id}`);
    expect(article).toMatchObject({
      title: 'Unfinished cutover plan',
      draft: true,
      userId: authorId,
    });
    expect(await owner<{ article: Article }>(`/api/articles/${id}`)).toMatchObject({
      article: { draft: true },
    });
  });

  it('lets only its author or a manager make an article a draft', async () => {
    const guide = await addArticle(author, clientPath(), { title: 'Shared checklist' });
    const refused = await reader<{ error: string }>(
      `/api/articles/${guide.id}`,
      { method: 'PATCH', json: { draft: true } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    // Anyone may still edit a published article's words, and sending the
    // state it already has is no change of state.
    const { article } = await reader<{ article: Article }>(`/api/articles/${guide.id}`, {
      method: 'PATCH',
      json: { body: 'Edited by a colleague.', draft: false },
    });
    expect(article).toMatchObject({ body: 'Edited by a colleague.', draft: false });
    const { article: hidden } = await owner<{ article: Article }>(`/api/articles/${guide.id}`, {
      method: 'PATCH',
      json: { draft: true },
    });
    expect(hidden.draft).toBe(true);
    await owner(`/api/articles/${guide.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('keeps a draft out of search for anyone else', async () => {
    expect(await finds(reader, 'zeta-draft-marker', 'Unfinished cutover plan')).toBe(false);
    expect(await finds(author, 'zeta-draft-marker', 'Unfinished cutover plan')).toBe(true);
    expect(await finds(owner, 'zeta-draft-marker', 'Unfinished cutover plan')).toBe(true);
  });

  it('links a draft to nothing until it is published', async () => {
    const link = await owner<{ error: string }>(
      `/api/annotations/property/${site.property}/relationships`,
      { method: 'POST', json: { kind: 'documents', toType: 'article', toId: draft.id, note: '' } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(link.error).toBe(API_ERROR.NOT_FOUND);
    await author(`/api/articles/${draft.id}`, { method: 'PATCH', json: { draft: false } });
    const { relationship } = await owner<{ relationship: RelationshipView }>(
      `/api/annotations/property/${site.property}/relationships`,
      { method: 'POST', json: { kind: 'documents', toType: 'article', toId: draft.id, note: '' } },
      HTTP_STATUS.CREATED,
    );
    expect(relationship.other).toMatchObject({ id: draft.id, name: 'Unfinished cutover plan' });
    // Back to a draft, the link is kept but no longer shown to anyone.
    await author(`/api/articles/${draft.id}`, { method: 'PATCH', json: { draft: true } });
    const { relationships } = await owner<{ relationships: RelationshipView[] }>(
      `/api/annotations/property/${site.property}/relationships`,
    );
    expect(relationships.map((entry) => entry.other.id)).not.toContain(draft.id);
    expect(await nodeHistory(owner, 'clients', site.client)).toContain(
      'article_edited: Unfinished cutover plan: Draft',
    );
  });

  it('leaves a draft past its review date out of "Needs attention"', async () => {
    const attention = await owner<Attention>('/api/attention');
    expect(attention.articlesReviewOverdue.rows.map((row) => row.name)).not.toContain(
      'Unfinished cutover plan',
    );
  });

  it('carries no article into the report, the kept offline copy, or the portal', async () => {
    await addArticle(author, `/api/properties/${site.property}`, {
      title: 'Property draft',
      body: 'The omega-draft-marker words.',
      draft: true,
    });
    const report = await call(`/api/properties/${site.property}/report`, { cookie: ownerCookie });
    expect(report.status).toBe(HTTP_STATUS.OK);
    expect(await report.text()).not.toContain('omega-draft-marker');
    const offline = await call(`/api/properties/${site.property}/offline`, { cookie: ownerCookie });
    expect(offline.status).toBe(HTTP_STATUS.OK);
    expect(await offline.text()).not.toContain('omega-draft-marker');
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'kb-portal',
          email: '',
          role: 'client',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: site.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = apiClient(await signInAs('kb-portal', PASSWORD));
    await portal(`/api/properties/${site.property}/articles`, {}, HTTP_STATUS.FORBIDDEN);
    await portal(`/api/clients/${site.client}/articles`, {}, HTTP_STATUS.FORBIDDEN);
  });
});

describe('article reviews', () => {
  let article: Article;

  beforeAll(async () => {
    article = await addArticle(owner, `/api/properties/${site.property}`, {
      title: 'ISP outage steps',
      reviewBy: LONG_AGO,
    });
  });

  it('counts and lists a published article past its review date, opening the article', async () => {
    const overview = await owner<Overview>('/api/overview');
    expect(overview.gaps.articlesReviewOverdue).toBe(1);
    const attention = await owner<Attention>('/api/attention');
    expect(attention.articlesReviewOverdue.total).toBe(1);
    expect(attention.articlesReviewOverdue.rows).toEqual([
      {
        type: 'property',
        id: site.property,
        name: 'ISP outage steps',
        detail: `Article · review was due ${LONG_AGO}`,
        path: [
          { type: 'client', id: site.client, name: 'Knowledge Co' },
          { type: 'property', id: site.property, name: 'Knowledge HQ' },
        ],
        href: `/articles/${article.id}`,
      },
    ]);
  });

  it('marks it reviewed: who and when, the next date, the history, and off the list', async () => {
    const response = await call(`/api/articles/${article.id}/reviews`, {
      method: 'POST',
      cookie: ownerCookie,
      json: { nextReviewBy: NEXT_YEAR, note: ' Checked against the new modem ' },
    });
    expect(response.status).toBe(HTTP_STATUS.CREATED);
    const marked = await response.json<{ article: Article; review: ArticleReview }>();
    expect(marked.article).toMatchObject({ reviewBy: NEXT_YEAR, reviewedBy: expect.any(String) });
    expect(marked.article.reviewedAt).not.toBeNull();
    expect(marked.review).toMatchObject({
      articleId: article.id,
      nextReviewBy: NEXT_YEAR,
      note: 'Checked against the new modem',
    });
    // A second review, by another account, with no next date: newest first.
    await author(
      `/api/articles/${article.id}/reviews`,
      { method: 'POST', json: {} },
      HTTP_STATUS.CREATED,
    );
    const { reviews } = await owner<{ reviews: ArticleReview[] }>(
      `/api/articles/${article.id}/reviews`,
    );
    expect(reviews.map((entry) => [entry.username, entry.nextReviewBy])).toEqual([
      ['kb-author', null],
      [marked.review.username, NEXT_YEAR],
    ]);
    const { article: after } = await owner<{ article: Article }>(`/api/articles/${article.id}`);
    expect(after).toMatchObject({ reviewBy: null, reviewedBy: 'kb-author' });
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history).toContain(`article_reviewed: ISP outage steps: next review by ${NEXT_YEAR}`);
    expect(history).toContain('article_reviewed: ISP outage steps');
    const attention = await owner<Attention>('/api/attention');
    expect(attention.articlesReviewOverdue.total).toBe(0);
  });

  it('sets and clears the review date with an edit, and refuses a bad one', async () => {
    const { article: dated } = await owner<{ article: Article }>(`/api/articles/${article.id}`, {
      method: 'PATCH',
      json: { reviewBy: LONG_AGO },
    });
    expect(dated.reviewBy).toBe(LONG_AGO);
    expect(await overdueCount()).toBe(1);
    const refused = await owner<{ error: string; issues: { path: string }[] }>(
      `/api/articles/${article.id}/reviews`,
      { method: 'POST', json: { nextReviewBy: '31/12/2030' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.issues.map((issue) => issue.path)).toEqual(['nextReviewBy']);
    await owner(`/api/articles/${article.id}`, { method: 'PATCH', json: { reviewBy: null } });
    expect(await overdueCount()).toBe(0);
  });

  it('takes its reviews with it when the article is deleted', async () => {
    const gone = await addArticle(owner, `/api/clients/${site.client}`, { title: 'Short-lived' });
    await owner(
      `/api/articles/${gone.id}/reviews`,
      { method: 'POST', json: {} },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/articles/${gone.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const missing = await owner<{ error: string }>(
      `/api/articles/${gone.id}/reviews`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    expect(missing.error).toBe(API_ERROR.NOT_FOUND);
  });
});
