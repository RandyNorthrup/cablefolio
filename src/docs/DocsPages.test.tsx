// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HTTP_STATUS,
  LOGIN_ATTEMPT_RETENTION_HOURS,
  SESSION_IDLE_TIMEOUT_DAYS,
  SOURCE_URL,
} from '../../shared/constants.ts';
import { APP_VERSION } from '../../shared/version.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { GUIDE } from './guide.ts';

// The app's pages about itself, signed out: the guide's index and its pages,
// What's new with the running release, and the two trust pages, each in the
// docs frame with the theme and the four pages, each filled from the constants
// the code runs on, and none of them asking for a session.

const SIGNED_OUT = { status: HTTP_STATUS.OK, body: { authenticated: false } };

afterEach(() => {
  vi.unstubAllGlobals();
});

function serve(version = APP_VERSION) {
  return fakeApi({
    'GET /api/auth/session': SIGNED_OUT,
    'GET /api/health': {
      status: HTTP_STATUS.OK,
      body: { status: 'ok', app: APP_NAME, version, database: 'ok' },
    },
  });
}

describe('the user guide', () => {
  it('lists every page and finds a task by its words', async () => {
    serve();
    render(<App initialPath="/help" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'User guide' })).toBeVisible();
    const pages = screen.getByRole('list', { name: 'Guide pages' });
    expect(within(pages).getAllByRole('heading', { level: 2 })).toHaveLength(GUIDE.length);
    expect(GUIDE.length).toBeGreaterThanOrEqual(14);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in the guide' }), {
      target: { value: 'offline' },
    });
    const narrowed = screen.getByRole('list', { name: 'Guide pages' });
    expect(within(narrowed).getAllByRole('heading', { level: 2 }).length).toBeLessThan(
      GUIDE.length,
    );
    expect(within(narrowed).getByRole('link', { name: 'Offline' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in the guide' }), {
      target: { value: 'zzz-no-such-words' },
    });
    expect(screen.getByText(/Nothing in the guide matches/u)).toBeInTheDocument();
  });

  it('opens a page with its sections beside it and the next page at its foot', async () => {
    serve();
    const [first, second] = GUIDE;
    render(<App initialPath={`/help/${first?.slug ?? ''}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: first?.title ?? '' }),
    ).toBeVisible();
    const onPage = screen.getByRole('navigation', { name: 'On this page' });
    const [section] = first?.sections ?? [];
    expect(within(onPage).getByRole('link', { name: section?.title ?? '' })).toHaveAttribute(
      'href',
      `#${section?.slug ?? ''}`,
    );
    // The section's heading carries the anchor the link names.
    expect(screen.getByRole('heading', { level: 2, name: section?.title ?? '' })).toHaveAttribute(
      'id',
      section?.slug ?? '',
    );
    const pager = screen.getByRole('navigation', { name: 'Next and previous pages' });
    expect(within(pager).getByRole('link', { name: second?.title ?? '' })).toHaveAttribute(
      'href',
      `/help/${second?.slug ?? ''}`,
    );
    // The frame: the four pages, this one current, and the theme.
    const nav = screen.getByRole('navigation', { name: 'About this app' });
    expect(within(nav).getByRole('link', { name: 'User guide' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByLabelText('Theme')).toBeInTheDocument();
  });

  it('says so for a page the guide does not have', async () => {
    serve();
    render(<App initialPath="/help/no-such-page" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No such guide page' }),
    ).toBeVisible();
  });
});

describe('the trust pages and What’s new', () => {
  it('shows the privacy notice with its figures from the constants', async () => {
    serve();
    render(<App initialPath="/privacy" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy notice' })).toBeVisible();
    const page = screen.getByRole('main');
    expect(page).toHaveTextContent(`deleted after ${String(LOGIN_ATTEMPT_RETENTION_HOURS)} hours`);
    expect(page).toHaveTextContent(
      `${String(SESSION_IDLE_TIMEOUT_DAYS)} days after you last used it`,
    );
    expect(page).not.toHaveTextContent('{{');
    expect(within(page).getByText('pm_session')).toBeInTheDocument();
  });

  it('shows the accessibility statement with its known gaps', async () => {
    serve();
    render(<App initialPath="/accessibility" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accessibility statement' }),
    ).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Known gaps' })).toHaveAttribute(
      'id',
      'known-gaps',
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Report a barrier' })).toBeVisible();
  });

  it('shows the running release and the latest changelog releases', async () => {
    serve();
    render(<App initialPath="/about" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: `About ${APP_NAME}` }),
    ).toBeVisible();
    expect(screen.getByRole('region', { name: 'This release' })).toHaveTextContent(
      `Release ${APP_VERSION}`,
    );
    expect(await screen.findByText('The server runs the same release.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'What’s new' })).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Unreleased')).toBeNull();
  });

  it('offers its source code and everybody else’s licenses to whoever uses it', async () => {
    serve();
    render(<App initialPath="/about" />);
    expect(await screen.findByRole('link', { name: 'source code' })).toHaveAttribute(
      'href',
      SOURCE_URL,
    );
    expect(screen.getByRole('link', { name: 'third-party software in it' })).toHaveAttribute(
      'href',
      '/third-party-notices.txt',
    );
  });

  it('says when the server has moved on to a newer release', async () => {
    serve('99.0.0');
    render(<App initialPath="/about" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'The server now runs release 99.0.0. Reload the page to get it.',
    );
  });
});
