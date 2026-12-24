// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, IDS, signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import { documentTitle } from './use-document-title.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('documentTitle', () => {
  it('names the page before the app, or the app alone while the name is unknown', () => {
    expect(documentTitle('Search')).toBe(`Search · ${APP_NAME}`);
    expect(documentTitle('')).toBe(APP_NAME);
    let unknown: string | undefined;
    expect(documentTitle(unknown)).toBe(APP_NAME);
  });
});

describe('page titles', () => {
  it('the login page says so', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');
    expect(document.title).toBe(`Sign in · ${APP_NAME}`);
  });

  it('the client list, then a client page once its name has loaded', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      ...baseRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: {
          client,
          properties: [],
          path: [{ type: 'client', id: client.id, name: client.name }],
        },
      },
    });
    const { unmount } = render(<App initialPath="/" />);
    await screen.findByRole('heading', { level: 1, name: 'Clients' });
    // The title effect can flush a tick after the heading paints, so wait for it.
    await waitFor(() => {
      expect(document.title).toBe(`Clients · ${APP_NAME}`);
    });
    unmount();
    render(<App initialPath={`/clients/${IDS.client}`} />);
    await waitFor(() => {
      expect(document.title).toBe(`${client.name} · ${APP_NAME}`);
    });
  });
});
