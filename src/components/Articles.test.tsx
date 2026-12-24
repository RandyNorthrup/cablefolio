// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { Articles } from './Articles.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { Article, ArticleSummary } from '../../shared/schemas/article.ts';

// The "Docs" section on a client or property page: its articles, each a link to
// its editor, and a "New article" that makes a blank one and opens it.

const ARTICLE_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const AT = '2026-09-06T08:00:00.000Z';
const LIST = `GET /api/clients/${IDS.client}/articles`;

const summary: ArticleSummary = {
  id: ARTICLE_ID,
  clientId: IDS.client,
  propertyId: null,
  title: 'Site summary',
  template: 'site_summary',
  userId: IDS.owner,
  username: 'randy',
  displayName: 'Randy N',
  createdAt: AT,
  updatedAt: AT,
  folder: '',
  reviewBy: null,
  draft: false,
  reviewedAt: null,
  reviewedBy: '',
};

function renderArticles(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [LIST]: { status: HTTP_STATUS.OK, body: { articles: [] } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <Articles nodeType="client" nodeId={IDS.client} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { api };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Another article of the list, with what sets it apart. */
function at(id: string, overrides: Partial<ArticleSummary>): ArticleSummary {
  return { ...summary, id, template: '', ...overrides };
}

describe('Articles', () => {
  it('lists each article with its template chip, linked to its editor', async () => {
    renderArticles({ [LIST]: { status: HTTP_STATUS.OK, body: { articles: [summary] } } });
    const list = await screen.findByRole('list', { name: 'Articles' });
    const [row] = within(list).getAllByRole('listitem');
    expect(within(row ?? list).getByRole('link', { name: 'Site summary' })).toHaveAttribute(
      'href',
      `/articles/${ARTICLE_ID}`,
    );
    expect(row).toHaveTextContent('Site summary');
  });

  it('omits the template chip and the author when an article has neither', async () => {
    const bare: ArticleSummary = {
      ...summary,
      id: 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3',
      title: 'Plain note',
      template: '',
      username: '',
      displayName: '',
    };
    renderArticles({ [LIST]: { status: HTTP_STATUS.OK, body: { articles: [bare] } } });
    const list = await screen.findByRole('list', { name: 'Articles' });
    const [row] = within(list).getAllByRole('listitem');
    expect(within(row ?? list).getByRole('link', { name: 'Plain note' })).toBeInTheDocument();
    // No template chip and no author name for a bare article.
    expect(within(row ?? list).queryByText('Site summary')).not.toBeInTheDocument();
    expect(within(row ?? list).queryByText('randy')).not.toBeInTheDocument();
    expect(within(row ?? list).queryByText('Randy N')).not.toBeInTheDocument();
  });

  it('says when there are none, and makes a blank article then opens it', async () => {
    const created: Article = {
      ...summary,
      id: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
      title: 'Untitled article',
      template: '',
      body: '',
    };
    const { api } = renderArticles({
      [`POST /api/clients/${IDS.client}/articles`]: {
        status: HTTP_STATUS.CREATED,
        body: { article: created },
      },
    });
    expect(await screen.findByText(/No articles yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New article' }));
    await waitFor(() => {
      const post = api.calls.find((call) => call.method === 'POST');
      expect(post?.path).toBe(`/api/clients/${IDS.client}/articles`);
      expect(post?.body).toMatchObject({ title: 'Untitled article', body: '', template: '' });
    });
    // The editor is opened at the new article.
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/articles/${created.id}`);
    });
  });

  it('groups by folder with counts, unfiled first, and marks a draft and a review due', async () => {
    renderArticles({
      [LIST]: {
        status: HTTP_STATUS.OK,
        body: {
          articles: [
            at('d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1', {
              title: 'Reboot order',
              folder: 'Runbooks',
            }),
            at('d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2', { title: 'Loose note' }),
            at('d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3', {
              title: 'ISP outage',
              folder: 'Runbooks',
              reviewBy: '2020-01-31',
            }),
            at('d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4', {
              title: 'VLAN plan',
              folder: 'Network',
              draft: true,
            }),
          ],
        },
      },
    });
    const unfiled = await screen.findByRole('list', { name: 'Articles' });
    expect(within(unfiled).getAllByRole('listitem')).toHaveLength(1);
    expect(unfiled).toHaveTextContent('Loose note');
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual(['Network 1', 'Runbooks 2']);
    const runbooks = screen.getByRole('list', { name: 'Runbooks' });
    expect(within(runbooks).getAllByRole('listitem')).toHaveLength(2);
    expect(within(runbooks).getByText('Review overdue')).toBeInTheDocument();
    expect(within(runbooks).queryByText('Draft')).not.toBeInTheDocument();
    const network = screen.getByRole('list', { name: 'Network' });
    expect(within(network).getByText('Draft')).toBeInTheDocument();
    expect(within(unfiled).queryByText('Review overdue')).not.toBeInTheDocument();
  });

  it('makes a new article published, in no folder, with no review date', async () => {
    const { api } = renderArticles({
      [`POST /api/clients/${IDS.client}/articles`]: {
        status: HTTP_STATUS.CREATED,
        body: { article: { ...summary, body: '' } },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New article' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        folder: '',
        reviewBy: null,
        draft: false,
      });
    });
  });
});
