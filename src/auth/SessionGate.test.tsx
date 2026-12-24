// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App, createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';
import { loginPathFor, SessionGate } from './SessionGate.tsx';

const UNREACHABLE = /Could not reach the server to check your session/u;

/** A server that answers the session check while `reachable` is true and drops the connection after. */
function sessionServer(reachable: () => boolean): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (): Promise<Response> => {
      if (!reachable()) {
        throw new TypeError('Failed to fetch');
      }
      return await Promise.resolve(Response.json(signedInSession));
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loginPathFor', () => {
  it('keeps the root redirect clean and encodes deeper paths', () => {
    expect(loginPathFor('/')).toBe('/login');
    expect(loginPathFor('/clients/abc?tab=1')).toBe('/login?next=%2Fclients%2Fabc%3Ftab%3D1');
  });
});

describe('SessionGate', () => {
  it('announces the check before the session answer arrives', () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/clients/abc" />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session');
  });

  it('sends an anonymous deep link to the login page with a return path', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/clients/abc" />);
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('reports a first check that cannot reach the server, since nothing else can answer it', async () => {
    sessionServer(() => false);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <SessionGate>
          <p>The app</p>
        </SessionGate>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  it('keeps the app on the last session answer when a refetch cannot reach the server', async () => {
    let reachable = true;
    sessionServer(() => reachable);
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <SessionGate>
          <p>The app</p>
        </SessionGate>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('The app')).toBeInTheDocument();

    // A write refetches every query, the session included, with no signal.
    reachable = false;
    await act(async () => {
      await client.invalidateQueries();
    });
    expect(client.getQueryState(['session'])?.status).toBe('error');
    expect(screen.getByText('The app')).toBeInTheDocument();
    expect(screen.queryByText(UNREACHABLE)).not.toBeInTheDocument();
  });
});
