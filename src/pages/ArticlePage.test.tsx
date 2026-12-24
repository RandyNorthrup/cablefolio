// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { createQueryClient } from '../App.tsx';
import { SESSION_QUERY_KEY } from '../auth/session.ts';
import { ToastProvider, ToastRegion } from '../components/Toast.tsx';
import { CurrentClientProvider } from '../context/current-client.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { expectNotOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { client, IDS, property, signedInSession, tree } from '../test-utils/fixtures.ts';
import { ArticlePage } from './ArticlePage.tsx';
import type { Article } from '../../shared/schemas/article.ts';

// The article: it opens as it reads, with its PDF, and its delete behind More.
// Edit turns it into its form: a title, a folder, a Markdown body with a
// preview, a starting template while the body is empty, a document import, a
// save, and a way out that asks before it drops unsaved words. An empty one
// opens on the form.

const ARTICLE_ID = 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0';
const AT = '2026-09-06T08:00:00.000Z';

function article(overrides: Partial<Article>): Article {
  return {
    id: ARTICLE_ID,
    clientId: IDS.client,
    propertyId: null,
    title: 'Untitled article',
    body: '',
    template: '',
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
    ...overrides,
  };
}

function renderArticle(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CurrentClientProvider>
        <ToastProvider>
          <ArticlePage id={ARTICLE_ID} />
          <ToastRegion />
        </ToastProvider>
      </CurrentClientProvider>
    </QueryClientProvider>,
  );
  return { api };
}

/** Opens the form of an article that opened as it reads. */
async function edit(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit article' }));
  return screen.getByRole('form', { name: 'Edit article' });
}

afterEach(() => {
  vi.unstubAllGlobals();
  // A delete leaves for the list the article was in, through the real address.
  window.history.replaceState(null, '', '/');
});

describe('ArticlePage', () => {
  it('shows the title and body, and previews the Markdown as escaped elements', async () => {
    const body =
      '# Steps\n\n**Reboot** the *modem* then run `reload`.\n\n- one\n- two\n\n1. first\n\n> mind the order';
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', body }) },
      },
    });
    // The blocks and inline runs render as real elements, not raw Markdown.
    const expectRendered = (): void => {
      expect(screen.getByRole('heading', { name: 'Steps' })).toBeInTheDocument();
      expect(screen.getByText('Reboot').tagName).toBe('STRONG');
      expect(screen.getByText('modem').tagName).toBe('EM');
      expect(screen.getByText('reload').tagName).toBe('CODE');
      expect(screen.getAllByRole('listitem')).toHaveLength(3);
      expect(screen.getByText('mind the order').closest('blockquote')).not.toBeNull();
    };
    expect(await screen.findByRole('heading', { level: 1, name: 'Runbook' })).toBeInTheDocument();
    // An article with a body opens as it reads; Edit shows the Markdown.
    expect(screen.queryByLabelText('Body (Markdown)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expectRendered();
    // The PDF link points at the export route.
    expect(screen.getByRole('link', { name: 'PDF' })).toHaveAttribute(
      'href',
      `/api/articles/${ARTICLE_ID}/pdf`,
    );
    const form = await edit();
    expect(within(form).getByLabelText('Title')).toHaveValue('Runbook');
    expect(within(form).getByLabelText('Body (Markdown)')).toHaveValue(body);
    expect(screen.queryByRole('heading', { name: 'Steps' })).not.toBeInTheDocument();
    // The form's own Save and Cancel are the two things to do while it is open.
    expect(screen.queryByRole('link', { name: 'PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
    const shownAs = within(form).getByRole('group', { name: 'Body shown as' });
    fireEvent.click(within(shownAs).getByRole('button', { name: 'Preview' }));
    expect(screen.queryByLabelText('Body (Markdown)')).not.toBeInTheDocument();
    expectRendered();
    fireEvent.click(within(shownAs).getByRole('button', { name: 'Write' }));
    expect(within(form).getByLabelText('Body (Markdown)')).toHaveValue(body);
  });

  it('reads as it was saved once a save has gone through', async () => {
    let saved = article({ title: 'Runbook', body: 'Old words.' });
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: () => ({
        status: HTTP_STATUS.OK,
        body: { article: saved },
      }),
      [`PATCH /api/articles/${ARTICLE_ID}`]: (body: unknown) => {
        saved = { ...saved, ...(body as Partial<Article>) };
        return { status: HTTP_STATUS.OK, body: { article: saved } };
      },
    });
    const form = await edit();
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: ' Reload ' } });
    fireEvent.change(within(form).getByLabelText('Body (Markdown)'), {
      target: { value: 'New words.' },
    });
    fireEvent.submit(form);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reload' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Edit article' })).not.toBeInTheDocument();
    expect(screen.getByText('New words.')).toBeInTheDocument();
    expect(screen.queryByText('Old words.')).not.toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
      title: 'Reload',
      body: 'New words.',
    });
  });

  it('asks before Cancel drops unsaved words, and leaves at once when there are none', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', body: 'Old words.' }) },
      },
    });
    // Nothing typed: Cancel goes straight back to the article as it reads.
    fireEvent.click(within(await edit()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Old words.')).toBeInTheDocument();

    const form = await edit();
    fireEvent.change(within(form).getByLabelText('Body (Markdown)'), {
      target: { value: 'New words.' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    const ask = screen.getByRole('group', { name: 'Confirm: Discard changes' });
    expect(ask).toHaveTextContent('Your edits to this article are not saved.');
    // Kept, the words are still in the form.
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Body (Markdown)')).toHaveValue('New words.');

    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Confirm: Discard changes' })).getByRole('button', {
        name: 'Discard',
      }),
    );
    expect(screen.queryByRole('form', { name: 'Edit article' })).not.toBeInTheDocument();
    expect(screen.getByText('Old words.')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
    // The dropped words are gone from the form too, when it is opened again.
    expect(within(await edit()).getByLabelText('Body (Markdown)')).toHaveValue('Old words.');
  });

  it('moves the focus into the form and back to the button that opened it', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', body: 'Old words.' }) },
      },
    });
    const form = await edit();
    expect(within(form).getByLabelText('Title')).toHaveFocus();
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit article' })).toHaveFocus();
  });

  it('opens an empty article on its form, and says it is empty once that is left', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({}) },
      },
    });
    const form = await screen.findByRole('form', { name: 'Edit article' });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Nothing written yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit article' })).toBeInTheDocument();
  });

  it('gives a field seat the article to read and its PDF, and nothing that changes it', async () => {
    // The app has the session before it draws any page.
    const queryClient = createQueryClient();
    queryClient.setQueryData(SESSION_QUERY_KEY, fieldSession);
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook' }) },
      },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <CurrentClientProvider>
          <ToastProvider>
            <ArticlePage id={ARTICLE_ID} />
          </ToastProvider>
        </CurrentClientProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Runbook' })).toBeInTheDocument();
    // Even an empty one, which opens on its form for whoever may write it.
    expect(screen.queryByRole('form', { name: 'Edit article' })).not.toBeInTheDocument();
    expect(screen.getByText('Nothing written yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PDF' })).toBeInTheDocument();
    expectNotOffered(['Edit article', 'More actions', 'Delete']);
  });

  it('fills a fresh article from a template, then saves the whole article', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({}) },
      },
      [`PATCH /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Reboot order', template: 'reboot_order' }) },
      },
    });
    await screen.findByLabelText('Title');
    fireEvent.change(screen.getByLabelText('Start from a template'), {
      target: { value: 'reboot_order' },
    });
    // The placeholder title is replaced and the body is filled.
    expect(screen.getByLabelText('Title')).toHaveValue('Reboot order');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Body (Markdown)').value).toContain(
      '# Reboot order',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const patch = api.calls.find((call) => call.method === 'PATCH')?.body as {
        title: string;
        template: string;
        body: string;
      };
      expect(patch.title).toBe('Reboot order');
      expect(patch.template).toBe('reboot_order');
      expect(patch.body).toContain('Power the equipment back on');
    });
  });

  it('points back to the property and names the template it started from', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: {
          article: article({
            propertyId: IDS.property,
            template: 'site_summary',
            body: '# Already written\n\nSome body text.',
          }),
        },
      },
    });
    await screen.findByRole('heading', { level: 1, name: 'Untitled article' });
    // A property article links back to the property's documents, not the client's.
    expect(screen.getByRole('link', { name: 'Back to the property' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}/files`,
    );
    // A started article past its template shows what it started from, not the picker.
    expect(
      screen.getByText(`Started from: Site summary · Edited ${formatDay(AT)}`),
    ).toBeInTheDocument();
    const form = await edit();
    expect(within(form).queryByLabelText('Start from a template')).not.toBeInTheDocument();
  });

  it('wears the trail every node page does once the client’s tree is in', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ propertyId: IDS.property, title: 'Gate runbook' }) },
      },
      [`GET /api/clients/${IDS.client}/tree`]: { status: HTTP_STATUS.OK, body: tree },
    });
    const trail = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: client.name })).toHaveAttribute(
      'href',
      `/clients/${IDS.client}`,
    );
    expect(within(trail).getByRole('link', { name: property.name })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    expect(within(trail).getByText('Gate runbook')).toHaveAttribute('aria-current', 'page');
    // The trail's back arrow replaces the plain link: it leads to the property's
    // documents, the part that lists its articles.
    expect(screen.getByRole('link', { name: `Back to ${property.name}` })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}/files`,
    );
    expect(screen.queryByRole('link', { name: /Back to the property/u })).not.toBeInTheDocument();
  });

  it('refuses to save without a title', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Has a title' }) },
      },
    });
    await screen.findByLabelText('Title');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A title is needed.')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('keeps a real title when a template is chosen, and does nothing for Blank', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Keep me' }) },
      },
    });
    await screen.findByLabelText('Title');
    // Blank makes no change while the body is still empty.
    fireEvent.change(screen.getByLabelText('Start from a template'), { target: { value: '' } });
    expect(screen.getByLabelText<HTMLTextAreaElement>('Body (Markdown)').value).toBe('');
    // A real template fills the body but leaves the person's own title alone.
    fireEvent.change(screen.getByLabelText('Start from a template'), {
      target: { value: 'reboot_order' },
    });
    expect(screen.getByLabelText('Title')).toHaveValue('Keep me');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Body (Markdown)').value).not.toBe('');
  });

  it('notes an unimportable file, a PDF, and appends a text import to an existing body', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({}) },
      },
    });
    const chooser = await screen.findByLabelText('Choose a file to import');
    // An unsupported type is refused with a note, not imported.
    fireEvent.change(chooser, {
      target: { files: [new File(['x'], 'evil.exe', { type: 'application/octet-stream' })] },
    });
    expect(await screen.findByText(/cannot be imported/u)).toBeInTheDocument();
    // A PDF leaves the honest note and no body.
    fireEvent.change(chooser, {
      target: { files: [new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText(/nothing was imported/u)).toBeInTheDocument();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Body (Markdown)').value).toBe('');
    // Text typed first, then an import, is appended rather than replaced.
    fireEvent.change(screen.getByLabelText('Body (Markdown)'), { target: { value: 'first' } });
    fireEvent.change(chooser, {
      target: { files: [new File(['second'], 'more.md', { type: 'text/markdown' })] },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Body (Markdown)')).toHaveValue('first\n\nsecond');
    });
  });

  it('imports a text file into the body', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({}) },
      },
    });
    await screen.findByLabelText('Body (Markdown)');
    const file = new File(['# Imported\n\nFrom a file'], 'notes.md', { type: 'text/markdown' });
    fireEvent.change(screen.getByLabelText('Choose a file to import'), {
      target: { files: [file] },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Body (Markdown)')).toHaveValue('# Imported\n\nFrom a file');
    });
  });

  it('deletes the article after a confirm', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Old note', body: 'Old words.' }) },
      },
      [`DELETE /api/articles/${ARTICLE_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    // Delete waits behind More, out of reach until it is opened.
    const more = await screen.findByRole('button', { name: 'More actions' });
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Delete article?' });
    expect(confirm).toHaveTextContent('Old note');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/articles/${ARTICLE_ID}`,
      );
    });
    // It goes back to the client's documents, the list it was removed from.
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/clients/${IDS.client}/files`);
    });
  });

  it('keeps Save off until something has changed', async () => {
    // A save of the same words would still stamp the article as edited today
    // and put it at the head of its list.
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', body: 'Steps.' }) },
      },
    });
    const form = await edit();
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Reload' } });
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('files the article in a folder the list already uses and keeps it a draft', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', body: 'Steps.' }) },
      },
      [`GET /api/clients/${IDS.client}/articles`]: {
        status: HTTP_STATUS.OK,
        body: {
          articles: [
            article({ id: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', folder: 'Network' }),
            article({ id: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', folder: 'Runbooks' }),
          ],
        },
      },
      [`PATCH /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', folder: 'Runbooks', draft: true }) },
      },
    });
    const folder = within(await edit()).getByLabelText('Folder');
    // The node's folders are offered, by name.
    await waitFor(() => {
      const options = [
        ...document.querySelectorAll(`#${folder.getAttribute('list') ?? ''} option`),
      ];
      expect(options.map((option) => option.getAttribute('value'))).toEqual([
        'Network',
        'Runbooks',
      ]);
    });
    fireEvent.change(folder, { target: { value: ' Runbooks ' } });
    fireEvent.click(await screen.findByLabelText('Draft: only you and the managers can see it'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        folder: 'Runbooks',
        draft: true,
      });
    });
    // The review date is never part of the editor's save: a review made meanwhile stands.
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).not.toHaveProperty('reviewBy');
  });

  it('offers the draft box only to the author or a manager', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user', userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
      },
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Colleague runbook' }) },
      },
    });
    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CurrentClientProvider>
          <ToastProvider>
            <ArticlePage id={ARTICLE_ID} />
          </ToastProvider>
        </CurrentClientProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByLabelText('Folder')).toBeInTheDocument();
    // Once the session is known, a colleague who neither wrote it nor manages is offered no box.
    await waitFor(() => {
      expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeDefined();
    });
    expect(
      screen.queryByLabelText('Draft: only you and the managers can see it'),
    ).not.toBeInTheDocument();
  });

  it('says a draft is a draft and links it to nothing until it is published', async () => {
    renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Plan', draft: true }) },
      },
    });
    expect(
      await screen.findByText('Only you and the managers can see it until it is published.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByLabelText('Draft: only you and the managers can see it'),
    ).toBeChecked();
    const related = screen.getByRole('region', { name: 'Relationships' });
    expect(related).toHaveTextContent('A draft is linked to nothing');
    expect(within(related).queryByRole('button')).not.toBeInTheDocument();
  });

  it('marks it reviewed with the next date and a note, and lists who reviewed it', async () => {
    const reviewed = {
      id: 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1',
      articleId: ARTICLE_ID,
      userId: IDS.owner,
      username: 'randy',
      displayName: 'Randy N',
      reviewedAt: AT,
      nextReviewBy: '2027-03-06',
      note: 'Checked on site',
    };
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: {
          article: article({
            title: 'Runbook',
            reviewBy: '2020-01-31',
            reviewedAt: AT,
            reviewedBy: 'Randy N',
          }),
        },
      },
      [`GET /api/articles/${ARTICLE_ID}/reviews`]: {
        status: HTTP_STATUS.OK,
        body: { reviews: [reviewed] },
      },
      [`POST /api/articles/${ARTICLE_ID}/reviews`]: {
        status: HTTP_STATUS.CREATED,
        body: { article: article({ reviewBy: '2027-03-06' }), review: reviewed },
      },
    });
    const review = await screen.findByRole('region', { name: 'Review' });
    // Past its date, it says so.
    expect(within(review).getByText('Review overdue')).toBeInTheDocument();
    expect(within(review).getByText('Last reviewed').nextElementSibling).toHaveTextContent(
      'by Randy N',
    );
    const log = await within(review).findByRole('list', { name: 'Reviews' });
    expect(log).toHaveTextContent('Checked on site');
    fireEvent.click(within(review).getByRole('button', { name: 'Mark reviewed' }));
    const sheet = screen.getByRole('dialog', { name: 'Mark reviewed' });
    // The next review is offered a while on; the reviewer can change it.
    expect(within(sheet).getByLabelText('Next review by')).not.toHaveValue('');
    fireEvent.change(within(sheet).getByLabelText('Next review by'), {
      target: { value: '2027-03-06' },
    });
    fireEvent.change(within(sheet).getByLabelText('Note'), {
      target: { value: 'Checked on site' },
    });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Mark reviewed' }));
    await waitFor(() => {
      const post = api.calls.find((call) => call.method === 'POST');
      expect(post?.path).toBe(`/api/articles/${ARTICLE_ID}/reviews`);
      expect(post?.body).toHaveProperty('nextReviewBy', '2027-03-06');
      expect(post?.body).toHaveProperty('note', 'Checked on site');
    });
  });

  it('sets or clears the review date on its own', async () => {
    const { api } = renderArticle({
      [`GET /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook', reviewBy: '2027-01-31' }) },
      },
      [`GET /api/articles/${ARTICLE_ID}/reviews`]: {
        status: HTTP_STATUS.OK,
        body: { reviews: [] },
      },
      [`PATCH /api/articles/${ARTICLE_ID}`]: {
        status: HTTP_STATUS.OK,
        body: { article: article({ title: 'Runbook' }) },
      },
    });
    const review = await screen.findByRole('region', { name: 'Review' });
    expect(await within(review).findByText(/Never reviewed/u)).toBeInTheDocument();
    fireEvent.click(within(review).getByRole('button', { name: 'Set review date' }));
    const sheet = screen.getByRole('dialog', { name: 'Set review date' });
    expect(within(sheet).getByLabelText('Review by')).toHaveValue('2027-01-31');
    fireEvent.change(within(sheet).getByLabelText('Review by'), { target: { value: '' } });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Set review date' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ reviewBy: null });
    });
  });
});
