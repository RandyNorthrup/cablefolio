// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const CHANGED = { status: HTTP_STATUS.NO_CONTENT };

/** A signed-in account still on its handover password until the change lands. */
function heldApi(changeReply: { status: number; body?: unknown } = CHANGED) {
  let held = true;
  return fakeApi({
    'GET /api/auth/session': () => ({
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role: 'user', passwordChangeRequired: held },
    }),
    'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    'POST /api/users/me/password': () => {
      held = changeReply.status !== HTTP_STATUS.NO_CONTENT;
      return changeReply;
    },
    'POST /api/auth/logout': { status: HTTP_STATUS.NO_CONTENT },
  });
}

function fill(current: string, next: string): void {
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: next } });
  fireEvent.submit(screen.getByRole('form', { name: 'Set password' }));
}

describe('PasswordChangeGate', () => {
  it('holds the account at a password screen, checks the policy, then lets it through', async () => {
    const api = heldApi();
    // A deep link is kept: the person lands where they were going once through.
    render(<App initialPath="/nowhere" />);
    expect(await screen.findByRole('heading', { name: 'Set your own password' })).toBeVisible();
    expect(screen.getByText('randy')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`Set your password · ${APP_NAME}`);
    });
    expect(screen.getByText(/not your username/u)).toBeInTheDocument();

    // The policy runs before anything is sent: the username is in the password.
    fill('handover-pass', 'my-randy-password');
    expect(screen.getByRole('alert')).toHaveTextContent('Must not contain the username');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fill('handover-pass', 'a-sound-choice-of-words');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      currentPassword: 'handover-pass',
      newPassword: 'a-sound-choice-of-words',
    });
    expect(screen.getByRole('navigation', { name: 'Account' })).toBeInTheDocument();
  });

  it('shows the server’s refusal and offers a way out by signing out', async () => {
    const api = heldApi({
      status: HTTP_STATUS.BAD_REQUEST,
      body: { error: API_ERROR.VALIDATION, message: 'The current password is not right' },
    });
    render(<App initialPath="/" />);
    await screen.findByRole('heading', { name: 'Set your own password' });
    fill('wrong-one', 'a-sound-choice-of-words');
    expect(await screen.findByRole('alert')).toHaveTextContent('The current password is not right');
    expect(screen.getByRole('heading', { name: 'Set your own password' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === '/api/auth/logout')).toBe(true);
    });
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
  });

  it('is not in the way of an account that chose its own password', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Set your own password' }),
    ).not.toBeInTheDocument();
  });
});
