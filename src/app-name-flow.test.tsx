// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { APP_VERSION } from '../shared/version.ts';
import { App } from './App.tsx';
import { documentTitle } from './hooks/use-document-title.ts';
import { fakeApi } from './test-utils/fake-api.ts';
import { signedInEmptyRoutes } from './test-utils/fixtures.ts';

// A deployment names itself in wrangler.jsonc (`vars.APP_NAME`), and the build
// writes that name into src/app-name.ts. Here the module answers with a name
// no deployment of this repository has, and everything a person reads follows
// it: the sign-in card, the header's wordmark, every tab's title, About, and
// the guide's frame. Nothing in the app may name the product any other way.

const NAME = 'Northwind Docs';

vi.mock('./app-name.ts', () => ({ APP_NAME: 'Northwind Docs' }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the deployment’s name', () => {
  it('heads the sign-in card and titles the tab before anyone signs in', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/login" />);
    expect(await screen.findByRole('heading', { level: 1, name: NAME })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`Sign in · ${NAME}`);
    });
    expect(documentTitle('Search')).toBe(`Search · ${NAME}`);
    expect(documentTitle('')).toBe(NAME);
  });

  it('is the header’s wordmark, leading home, once signed in', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    const banner = await screen.findByRole('banner');
    expect(await within(banner).findByRole('link', { name: NAME })).toHaveAttribute('href', '/');
    await waitFor(() => {
      expect(document.title).toBe(`Clients · ${NAME}`);
    });
  });

  it('names About and the way back from the guide', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { authenticated: false } },
      'GET /api/health': {
        status: HTTP_STATUS.OK,
        body: { status: 'ok', app: NAME, version: APP_VERSION, database: 'ok' },
      },
    });
    const { unmount } = render(<App initialPath="/about" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: `About ${NAME}` }),
    ).toBeInTheDocument();
    unmount();
    render(<App initialPath="/help" />);
    expect(
      await screen.findByRole('link', { name: /^Back to Northwind Docs/u }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^How to get things done in Northwind Docs, /u)).toBeVisible();
  });
});
