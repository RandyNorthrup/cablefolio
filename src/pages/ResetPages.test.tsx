// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const anonymous = {
  'GET /api/auth/session': {
    status: HTTP_STATUS.OK,
    body: { authenticated: false, mail: true },
  },
};

describe('ForgotPage', () => {
  it('asks for an address or a username and says a link is on its way, whoever that is', async () => {
    const api = fakeApi({
      ...anonymous,
      'POST /api/auth/reset/request': { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath="/forgot" />);
    fireEvent.change(await screen.findByLabelText('Email or username'), {
      target: { value: 'randy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('a link is on its way');
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({ username: 'randy' });
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('passes on the server explanation when mail is not set up', async () => {
    fakeApi({
      ...anonymous,
      'POST /api/auth/reset/request': {
        status: HTTP_STATUS.SERVICE_UNAVAILABLE,
        body: {
          error: API_ERROR.MAIL_UNAVAILABLE,
          message: 'Password reset by email is not set up here; ask an admin to set a new password',
        },
      },
    });
    render(<App initialPath="/forgot" />);
    fireEvent.change(await screen.findByLabelText('Email or username'), {
      target: { value: 'randy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ask an admin');
  });
});

describe('ResetPage', () => {
  it('sets a new password with the token from the link', async () => {
    const api = fakeApi({
      ...anonymous,
      'POST /api/auth/reset': { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath="/reset?token=abc123" />);
    const form = await screen.findByRole('form', { name: 'Set password' });
    // The policy is checked here before the link is spent on a bad choice.
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: '123456789012' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: '123456789012' },
    });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('Digits alone are too easy to guess');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'a-brand-new-phrase' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'something-else' },
    });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('The passwords do not match');
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'a-brand-new-phrase' },
    });
    fireEvent.submit(form);
    expect(await screen.findByRole('status')).toHaveTextContent('Your password is set');
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      token: 'abc123',
      password: 'a-brand-new-phrase',
    });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('explains a stale link and a missing token', async () => {
    fakeApi({
      ...anonymous,
      'POST /api/auth/reset': {
        status: HTTP_STATUS.BAD_REQUEST,
        body: {
          error: API_ERROR.VALIDATION,
          message: 'This reset link has expired or was already used',
        },
      },
    });
    render(<App initialPath="/reset?token=stale" />);
    const form = await screen.findByRole('form', { name: 'Set password' });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'a-brand-new-phrase' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'a-brand-new-phrase' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('expired or was already used');
    });
    vi.unstubAllGlobals();
    fakeApi(anonymous);
    render(<App initialPath="/reset" />);
    expect(await screen.findByText(/missing its token/u)).toBeInTheDocument();
  });
});
