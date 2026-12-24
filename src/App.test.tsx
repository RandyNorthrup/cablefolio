// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { APP_NAME } from './app-name.ts';
import { App } from './App.tsx';
import { clearSessionEnded, reportSessionEnded } from './auth/expiry.ts';
import { fakeApi } from './test-utils/fake-api.ts';
import { signedInEmptyRoutes } from './test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('sends an anonymous visitor to the login page', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('heading', { level: 1, name: APP_NAME })).toBeInTheDocument();
    expect(screen.getByLabelText('Email or username')).toBeInTheDocument();
  });

  it('shows the shell to a signed-in user', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Clients' })).toBeInTheDocument();
    });
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Account: / })).toBeInTheDocument();
  });

  it('reports when the session cannot be checked', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal_error' },
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server');
  });

  it('uses the browser history when no in-memory path is given', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    history.replaceState(null, '', '/clients/abc');
    render(<App />);
    // The gate sends an anonymous visitor to the login page through the real history.
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
    expect(window.location.search).toBe('?next=%2Fclients%2Fabc');
    history.replaceState(null, '', '/');
  });

  it('leaves the session cache alone when a session ends before it was ever read', () => {
    fakeApi({
      'GET /api/auth/session': () => new Promise<never>(vi.fn()),
    });
    render(<App initialPath="/" />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session');
    reportSessionEnded();
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session');
    clearSessionEnded();
  });
});
