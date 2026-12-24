// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { client, signedInEmptyRoutes } from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QueryState', () => {
  it("shows the server's words when a page cannot load, and tries again on request", async () => {
    let attempts = 0;
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': () => {
        attempts += 1;
        return attempts === 1
          ? {
              status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
              body: { error: API_ERROR.INTERNAL, message: 'The database is being upgraded' },
            }
          : { status: HTTP_STATUS.OK, body: { clients: [client] } };
      },
    });
    render(<App initialPath="/" />);
    const failure = await screen.findByRole('alert');
    expect(failure).toHaveTextContent('Could not load the client list.');
    expect(failure).toHaveTextContent('The database is being upgraded');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const main = within(screen.getByRole('main'));
    expect(await main.findByRole('link', { name: /Acme Dental/u })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('says which record is gone under a heading, and offers the way on', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      [`GET /api/clients/${client.id}`]: {
        status: HTTP_STATUS.NOT_FOUND,
        body: { error: API_ERROR.NOT_FOUND, message: 'Client not found' },
      },
    });
    render(<App initialPath={`/clients/${client.id}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This client no longer exists' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('quotes the reference of a 5xx so the person can report it, but not of a 4xx', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: API_ERROR.INTERNAL, message: 'Unexpected server error', requestId: 'req-7' },
      },
    });
    const { unmount } = render(<App initialPath="/" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unexpected server error (Reference req-7)',
    );
    unmount();

    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: API_ERROR.FORBIDDEN, message: 'Not for you', requestId: 'req-8' },
      },
    });
    render(<App initialPath="/" />);
    const refused = await screen.findByRole('alert');
    expect(refused).toHaveTextContent('Not for you');
    expect(refused).not.toHaveTextContent('Reference');
  });
});
