// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi, type FakeReply } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';
import { safeNextPath } from './LoginPage.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

function fillAndSubmit(username: string, password: string): void {
  fireEvent.change(screen.getByLabelText('Email or username'), { target: { value: username } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

/** The session and home-page reads, answering "signed in" once `open()` has been called. */
function sessionRoutes(): { routes: Record<string, FakeHandler>; open: () => void } {
  let authenticated = false;
  return {
    open: () => {
      authenticated = true;
    },
    routes: {
      'GET /api/auth/session': () => ({
        status: HTTP_STATUS.OK,
        body: authenticated ? signedInSession : { authenticated: false, mail: false },
      }),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
    },
  };
}

function sessionFlipApi(): { calls: { path: string; body: unknown }[] } {
  const session = sessionRoutes();
  return fakeApi({
    ...session.routes,
    'POST /api/auth/login': (body) => {
      const { password } = body as { password: string };
      if (password === 'right') {
        session.open();
        return { status: HTTP_STATUS.NO_CONTENT };
      }
      return {
        status: HTTP_STATUS.UNAUTHORIZED,
        body: { error: API_ERROR.INVALID_CREDENTIALS, message: 'Incorrect username or password' },
      };
    },
  });
}

describe('safeNextPath', () => {
  it('accepts only same-site absolute paths', () => {
    expect(safeNextPath('next=%2Fclients%2F1')).toBe('/clients/1');
    expect(safeNextPath('')).toBe('/');
    expect(safeNextPath('next=https%3A%2F%2Fevil.example')).toBe('/');
    expect(safeNextPath('next=%2F%2Fevil.example')).toBe('/');
  });
});

describe('LoginPage', () => {
  it('links to the guide, What’s new, and the accessibility and privacy pages', async () => {
    sessionFlipApi();
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');
    const about = screen.getByRole('navigation', { name: 'About this app' });
    expect(within(about).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(within(about).getByRole('link', { name: 'Accessibility' })).toHaveAttribute(
      'href',
      '/accessibility',
    );
    expect(within(about).getByRole('link', { name: 'User guide' })).toHaveAttribute(
      'href',
      '/help',
    );
    // The sign-in form itself is unchanged: the links sit outside it.
    expect(within(about).queryByRole('button')).toBeNull();
  });

  it('signs in and lands on the home page', async () => {
    const api = sessionFlipApi();
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');

    fillAndSubmit('randy', 'right');
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    const loginCall = api.calls.find((call) => call.path === '/api/auth/login');
    expect(loginCall?.body).toEqual({ username: 'randy', password: 'right' });
  });

  it('shows the server message on a wrong password and stays on the page', async () => {
    sessionFlipApi();
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');
    fillAndSubmit('randy', 'wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect username or password');
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('explains a network failure', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    fillAndSubmit('randy', 'x');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server');
  });

  it('returns to the page the visitor asked for', async () => {
    sessionFlipApi();
    render(<App initialPath="/nowhere" />);
    await screen.findByLabelText('Email or username');
    fillAndSubmit('randy', 'right');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    });
  });

  it('leads to the forgot-password page', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { authenticated: false, mail: false },
      },
    });
    render(<App initialPath="/login" />);
    expect(await screen.findByRole('link', { name: 'Forgot your password?' })).toHaveAttribute(
      'href',
      '/forgot',
    );
  });
});

/** A sign-in that stops at the code step; `codeReply` decides what the code step answers. */
function mfaApi(codeReply: (code: string) => FakeReply) {
  const session = sessionRoutes();
  return fakeApi({
    ...session.routes,
    'POST /api/auth/login': { status: HTTP_STATUS.OK, body: { mfaRequired: true } },
    'POST /api/auth/login/mfa': (body) => {
      const reply = codeReply((body as { code: string }).code);
      if (reply.status === HTTP_STATUS.NO_CONTENT) {
        session.open();
      }
      return reply;
    },
  });
}

async function reachCodeStep(): Promise<HTMLElement> {
  render(<App initialPath="/login" />);
  await screen.findByLabelText('Email or username');
  fillAndSubmit('randy', 'right');
  const field = await screen.findByLabelText('Code');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Enter the code from your authenticator app',
  );
  return field;
}

describe('LoginPage with a second factor', () => {
  it('asks for the app code in the same form, focuses the field, and signs in on a right one', async () => {
    const api = mfaApi((code) =>
      code === '123456'
        ? { status: HTTP_STATUS.NO_CONTENT }
        : {
            status: HTTP_STATUS.UNAUTHORIZED,
            body: { error: API_ERROR.INVALID_CODE, message: 'That code is not right' },
          },
    );
    const field = await reachCodeStep();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    fireEvent.change(field, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right');

    fireEvent.change(field, { target: { value: ' 123456 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeInTheDocument();
    const codeCalls = api.calls.filter((call) => call.path === '/api/auth/login/mfa');
    expect(codeCalls.map((call) => call.body)).toEqual([{ code: '000000' }, { code: '123456' }]);
  });

  it('switches to a recovery code and back, and passes the server’s lockout message on', async () => {
    mfaApi(() => ({
      status: HTTP_STATUS.TOO_MANY_REQUESTS,
      body: {
        error: API_ERROR.RATE_LIMITED,
        message: 'Too many failed sign-in attempts; try again later',
      },
    }));
    await reachCodeStep();
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    const recovery = screen.getByLabelText('Recovery code');
    expect(recovery).toHaveFocus();
    expect(recovery).not.toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByRole('status')).toHaveTextContent('Enter one of your recovery codes');
    fireEvent.change(recovery, { target: { value: 'abcd-efgh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many failed sign-in attempts');
    fireEvent.click(screen.getByRole('button', { name: 'Use the authenticator app instead' }));
    expect(screen.getByLabelText('Code')).toHaveValue('');
    expect(screen.queryByLabelText('Recovery code')).not.toBeInTheDocument();
  });

  it('starts over on request, and on its own when the challenge has expired', async () => {
    mfaApi(() => ({
      status: HTTP_STATUS.UNAUTHORIZED,
      body: { error: API_ERROR.CHALLENGE_EXPIRED, message: 'Start signing in again' },
    }));
    const field = await reachCodeStep();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByRole('alert')).toHaveTextContent('');

    fillAndSubmit('randy', 'right');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(field).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Start signing in again');
    // The message belongs to the expired attempt: a new one starts clean.
    fillAndSubmit('randy', 'right');
    await screen.findByLabelText('Code');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('alert')).toHaveTextContent('');
  });
});
