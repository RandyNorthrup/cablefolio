// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, ARTICLE_TITLE_MAX_LENGTH, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Article, ArticleSummary } from '../shared/schemas/article.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

// Articles against the real Worker: a knowledge base per client and per
// property, edited field by field with a history entry, found by search, and
// gone with the node it hangs off.

let api: ApiClient;
let site: Site;
let other: Site;

async function listArticles(path: string): Promise<ArticleSummary[]> {
  const { articles } = await api<{ articles: ArticleSummary[] }>(`${path}/articles`);
  return articles;
}

async function addArticle(
  path: string,
  input: { title: string; body?: string; template?: string },
): Promise<Article> {
  const { article } = await api<{ article: Article }>(
    `${path}/articles`,
    { method: 'POST', json: { body: '', template: '', ...input } },
    HTTP_STATUS.CREATED,
  );
  return article;
}

async function find(query: string): Promise<SearchResponse> {
  return await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
}

async function articleCount(): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM articles').first<{ n: number }>();
  return row?.n ?? 0;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Docs Dental', property: 'Docs Clinic' });
  other = await createSite(api, { client: 'Other Docs', property: 'Elsewhere' });
});

describe('articles', () => {
  it('needs a session, a node that exists, and a title', async () => {
    const anonymous = await call(`/api/clients/${site.client}/articles`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    // A room is not a knowledge-base node; a property id under /clients is not a client.
    const room = await call(`/api/rooms/${site.room}/articles`, { cookie: await login() });
    expect(room.status).toBe(HTTP_STATUS.NOT_FOUND);
    const wrongKind = await api<{ error: string }>(
      `/api/clients/${site.property}/articles`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    expect(wrongKind.error).toBe(API_ERROR.NOT_FOUND);
    for (const title of [' ', 'x'.repeat(ARTICLE_TITLE_MAX_LENGTH + 1)]) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/clients/${site.client}/articles`,
        { method: 'POST', json: { title, body: '', template: '' } },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual(['title']);
    }
  });

  it('files client articles and property articles separately, newest edit first', async () => {
    const summary = await addArticle(`/api/clients/${site.client}`, {
      title: 'Site summary',
      body: '# Site summary\n\nThe core switch is in the closet.',
      template: 'site_summary',
    });
    expect(summary).toMatchObject({
      clientId: site.client,
      propertyId: null,
      title: 'Site summary',
      template: 'site_summary',
      username: expect.any(String),
    });
    const reboot = await addArticle(`/api/properties/${site.property}`, {
      title: 'Reboot order',
      body: '1. Modem\n2. Firewall',
    });
    expect(reboot).toMatchObject({ clientId: site.client, propertyId: site.property });

    // The client list holds only its own (property_id null); the property list holds its own.
    const clientDocs = await listArticles(`/api/clients/${site.client}`);
    expect(clientDocs.map((entry) => entry.title)).toEqual(['Site summary']);
    const propertyDocs = await listArticles(`/api/properties/${site.property}`);
    expect(propertyDocs.map((entry) => entry.title)).toEqual(['Reboot order']);
    // A list row is a summary and carries no body; the single-article read does.
    const [row] = await listArticles(`/api/clients/${site.client}`);
    expect(row === undefined ? true : 'body' in row).toBe(false);
    const { article } = await api<{ article: Article }>(`/api/articles/${summary.id}`);
    expect(article.body).toContain('core switch is in the closet');
  });

  it('edits an article field by field, and records who changed what on the node', async () => {
    const article = await addArticle(`/api/clients/${site.client}`, { title: 'Runbook' });
    const single = await call(`/api/articles/${article.id}`, { cookie: await login() });
    const etag = single.headers.get('ETag');
    expect(etag).not.toBeNull();

    const { article: edited } = await api<{ article: Article }>(`/api/articles/${article.id}`, {
      method: 'PATCH',
      json: { title: 'Outage runbook', body: 'Call the ISP.' },
    });
    expect(edited).toMatchObject({ title: 'Outage runbook', body: 'Call the ISP.' });

    const history = await nodeHistory(api, 'clients', site.client);
    expect(history).toContain('article_added: Runbook');
    expect(
      history.some((line) => line.startsWith('article_edited: Outage runbook: Title, Body')),
    ).toBe(true);

    // A stale write (the old version) is refused, nothing written.
    const stale = await call(`/api/articles/${article.id}`, {
      method: 'PATCH',
      cookie: await login(),
      json: { title: 'Nope' },
      headers: { 'If-Match': etag ?? '' },
    });
    expect(stale.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);
    expect(await api<{ article: Article }>(`/api/articles/${article.id}`)).toMatchObject({
      article: { title: 'Outage runbook' },
    });
  });

  it('finds an article by its title and by its body, naming the node it hangs off', async () => {
    await addArticle(`/api/properties/${other.property}`, {
      title: 'Kilostream cutover',
      body: 'The unique-marker-zeta switch is on rack two.',
    });
    const byTitle = await find('Kilostream');
    expect(byTitle.results.some((hit) => hit.matched.includes('Article Kilostream cutover'))).toBe(
      true,
    );
    const byBody = await find('unique-marker-zeta');
    const hit = byBody.results.find((entry) => entry.matched.startsWith('Article'));
    // The hit opens the part of the property that lists its articles.
    expect(hit).toMatchObject({
      type: 'property',
      id: other.property,
      href: `/properties/${other.property}/files`,
    });
  });

  it('answers the PDF route (unavailable without a browser binding, honestly)', async () => {
    const article = await addArticle(`/api/clients/${site.client}`, { title: 'For PDF' });
    const response = await call(`/api/articles/${article.id}/pdf`, { cookie: await login() });
    // There is no Browser Rendering binding under test, so the route says so
    // (503) rather than failing with a 500.
    expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await response.json()).toMatchObject({ error: API_ERROR.PDF_UNAVAILABLE });
  });

  it('deletes an article, and takes them all when the client is deleted', async () => {
    const gone = await createSite(api, { client: 'Temp Docs', property: 'Temp' });
    const clientArticle = await addArticle(`/api/clients/${gone.client}`, { title: 'Client note' });
    await addArticle(`/api/properties/${gone.property}`, { title: 'Property note' });

    const before = await articleCount();
    await api(`/api/articles/${clientArticle.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await articleCount()).toBe(before - 1);
    expect(await nodeHistory(api, 'clients', gone.client)).toContain(
      'article_removed: Client note',
    );

    // Deleting the client cascades through its property article too.
    await api(`/api/clients/${gone.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const remaining = await env.DB.prepare(
      'SELECT count(*) AS n FROM articles WHERE client_id = ?1',
    )
      .bind(gone.client)
      .first<{ n: number }>();
    expect(remaining?.n).toBe(0);
  });
});
