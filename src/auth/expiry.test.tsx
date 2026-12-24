// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { apiRequest } from '../api/http.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import { clearSessionEnded, onSessionEnded } from './expiry.ts';

const GONE = {
  status: HTTP_STATUS.UNAUTHORIZED,
  body: { error: API_ERROR.UNAUTHENTICATED, message: 'Sign in to continue' },
};

afterEach(() => {
  vi.unstubAllGlobals();
  clearSessionEnded();
});

describe('reporting an ended session', () => {
  it('fires for a 401 unauthenticated from a protected route only', async () => {
    const listener = vi.fn();
    const stop = onSessionEnded(listener);
    fakeApi({
      'GET /api/clients': GONE,
      'POST /api/auth/login': {
        status: HTTP_STATUS.UNAUTHORIZED,
        body: { error: API_ERROR.INVALID_CREDENTIALS, message: 'Incorrect username or password' },
      },
      'GET /api/users': {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: API_ERROR.FORBIDDEN, message: 'Admins only' },
      },
    });
    await expect(apiRequest('/api/auth/login', z.unknown(), { method: 'POST' })).rejects.toThrow();
    await expect(apiRequest('/api/users', z.unknown())).rejects.toThrow();
    expect(listener).not.toHaveBeenCalled();
    await expect(apiRequest('/api/clients', z.unknown())).rejects.toThrow('Sign in to continue');
    expect(listener).toHaveBeenCalledOnce();
    stop();
    await expect(apiRequest('/api/clients', z.unknown())).rejects.toThrow();
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe('a session that ends mid-visit', () => {
  it('sends the person to the login page with an explanation, then clears it on sign-in', async () => {
    // The session check still says "signed in" (a cached cookie), but the
    // first data request finds the session gone; signing in again mends it.
    let stale = true;
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': () => (stale ? GONE : { status: HTTP_STATUS.OK, body: { clients: [] } }),
      'POST /api/auth/login': () => {
        stale = false;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Your session ended. Sign in again.');

    fireEvent.change(screen.getByLabelText('Email or username'), { target: { value: 'randy' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => {
      expect(screen.queryByText('Your session ended. Sign in again.')).not.toBeInTheDocument();
    });
  });
});
