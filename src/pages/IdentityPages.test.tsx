// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { leaveFor } from '../auth/leave.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';
import { providerOutcome } from './LoginPage.tsx';

// The ways into an account besides a password, as the sign-in pages draw them:
// "Continue with Google" where the server is set up for it, the outcome a
// provider's redirect back carries, the code step it may still owe, the sign-up
// form, what both pages link of the service's terms, the page a confirmation link opens, and the page an invitation opens,
// for a new address and for an existing account.

vi.mock('../auth/leave.ts', () => ({ leaveFor: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(leaveFor).mockReset();
});

/** Where a server that has terms of service keeps them. */
const TERMS = {
  termsUrl: 'https://service.example/terms/',
  dpaUrl: 'https://service.example/dpa/',
  privacyUrl: 'https://service.example/privacy/',
};
const SIGN_UP = 'Create account';

/** The signed-out session of a server with sign-up and both providers on. */
function signedOut(extra: Record<string, unknown> = {}) {
  return {
    status: HTTP_STATUS.OK,
    body: {
      authenticated: false,
      mail: true,
      signup: true,
      providers: ['google', 'microsoft'],
      ...extra,
    },
  };
}

describe('the sign-in page with Google and Microsoft', () => {
  it('offers each provider the server is set up for, and leaves for the page the Worker names', async () => {
    const api = fakeApi({
      'GET /api/auth/session': signedOut(),
      'POST /api/auth/oidc/google/start': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s' },
      },
    });
    render(<App initialPath="/login" />);
    const group = await screen.findByRole('group', { name: 'Other ways to sign in' });
    expect(
      within(group).getByRole('button', { name: 'Continue with Microsoft' }),
    ).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=s');
    });
    expect(api.calls.find((call) => call.path === '/api/auth/oidc/google/start')?.body).toEqual({
      intent: 'signin',
    });
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/signup',
    );
  });

  it('links the service’s terms and privacy policy, where it has them', async () => {
    fakeApi({ 'GET /api/auth/session': signedOut({ terms: TERMS }) });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('link', { name: /^Terms of service/u })).toHaveAttribute(
      'href',
      TERMS.termsUrl,
    );
    expect(screen.getByRole('link', { name: /^Privacy policy/u })).toHaveAttribute(
      'href',
      TERMS.privacyUrl,
    );
    // The service's policy carries the app's notice: one link about privacy, not two.
    expect(screen.queryByRole('link', { name: 'Privacy' })).not.toBeInTheDocument();
    cleanup();
    fakeApi({ 'GET /api/auth/session': signedOut() });
    render(<App initialPath="/" />);
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Privacy policy/u })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy' })).toBeInTheDocument();
  });

  it('draws no provider and no sign-up where the server has neither', async () => {
    fakeApi({
      'GET /api/auth/session': signedOut({ signup: false, providers: [] }),
    });
    render(<App initialPath="/login" />);
    await screen.findByLabelText('Email or username');
    expect(screen.queryByRole('group', { name: 'Other ways to sign in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
  });

  it('says how a provider sign-in ended, and asks for the code one still owes', async () => {
    fakeApi({ 'GET /api/auth/session': signedOut() });
    render(<App initialPath="/login?oidc=link_first&provider=microsoft" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An account already uses this address. Sign in with your password, then link Microsoft',
    );
    expect(providerOutcome('oidc=rejected&provider=google')).toBe(
      'Google did not confirm who you are. Try again.',
    );
    expect(providerOutcome('oidc=whatever&provider=google')).toBeNull();
    expect(providerOutcome('oidc=rejected&provider=github')).toBeNull();
  });

  it('opens on the code step after a provider sign-in that owes one', async () => {
    fakeApi({ 'GET /api/auth/session': signedOut() });
    render(<App initialPath="/login?step=code" />);
    expect(await screen.findByLabelText('Code')).toHaveFocus();
  });
});

/** Fill the sign-up form as Ana of Harbor IT with password, and send it. */
async function signUpWith(password: string): Promise<void> {
  render(<App initialPath="/signup" />);
  fireEvent.change(await screen.findByLabelText('Email'), {
    target: { value: 'ana@harbor.test' },
  });
  fireEvent.change(screen.getByLabelText('Organization name'), {
    target: { value: 'Harbor IT' },
  });
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana Ruiz' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('the sign-up page', () => {
  it('sends the address, the organization, the name, and the password, then says to check the inbox', async () => {
    const api = fakeApi({
      'GET /api/auth/session': signedOut(),
      'POST /api/auth/signup': { status: HTTP_STATUS.NO_CONTENT },
    });
    await signUpWith('violet-ferry-crossing-42');
    // There are no plans here, so there is none to choose.
    expect(screen.queryByRole('group', { name: 'Start on' })).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Check your inbox');
    expect(api.calls.find((call) => call.path === '/api/auth/signup')?.body).toEqual({
      email: 'ana@harbor.test',
      organizationName: 'Harbor IT',
      displayName: 'Ana Ruiz',
      password: 'violet-ferry-crossing-42',
      plan: 'trial',
    });
  });

  it('starts on the trial unless the Free plan is chosen, and says what each gives', async () => {
    const api = fakeApi({
      'GET /api/auth/session': signedOut({ providers: ['google'], billing: true }),
      'POST /api/auth/signup': { status: HTTP_STATUS.NO_CONTENT },
      'POST /api/auth/oidc/google/start': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' },
      },
    });
    render(<App initialPath="/signup" />);
    const choice = await screen.findByRole('group', { name: 'Start on' });
    const trial = within(choice).getByRole('button', { name: '14-day Pro trial' });
    const free = within(choice).getByRole('button', { name: 'Free plan' });
    expect(trial).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByText(/Every Pro feature free for 14 days, with no card/u),
    ).toBeInTheDocument();
    fireEvent.click(free);
    expect(free).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByText(
        'One person and a few properties, with no card and no end date. Subscribe whenever you need more.',
      ),
    ).toBeInTheDocument();
    // A provider sign-up carries the same choice.
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path === '/api/auth/oidc/google/start')?.body).toEqual({
        intent: 'signin',
        plan: 'free',
      });
    });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@harbor.test' } });
    fireEvent.change(screen.getByLabelText('Organization name'), {
      target: { value: 'Harbor IT' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'violet-ferry-crossing-42' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path === '/api/auth/signup')?.body).toMatchObject({
        plan: 'free',
      });
    });
  });

  it('says above its button that the terms are asked for next, and links them', async () => {
    fakeApi({ 'GET /api/auth/session': signedOut({ terms: TERMS }) });
    render(<App initialPath="/signup" />);
    const said = await screen.findByText(/^Before your organization opens/u);
    expect(said).toHaveTextContent(
      /you will be asked to agree to the Terms of service.* and Data processing agreement.*\. The Privacy policy.* explains how we use what you enter here\.$/u,
    );
    expect(
      within(said)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([TERMS.termsUrl, TERMS.dpaUrl, TERMS.privacyUrl]);
    const button = screen.getByRole('button', { name: SIGN_UP });
    expect(said.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    cleanup();
    fakeApi({ 'GET /api/auth/session': signedOut() });
    render(<App initialPath="/signup" />);
    expect(await screen.findByRole('button', { name: SIGN_UP })).toBeInTheDocument();
    expect(screen.queryByText(/^Before your organization opens/u)).not.toBeInTheDocument();
  });

  it('refuses a weak password before sending anything, in the form’s alert', async () => {
    const api = fakeApi({ 'GET /api/auth/session': signedOut() });
    await signUpWith('password');
    expect(await screen.findByText('Too common: contains "password"')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path === '/api/auth/signup')).toBe(false);
  });

  it('says accounts are by invitation where sign-up is off', async () => {
    fakeApi({ 'GET /api/auth/session': signedOut({ signup: false }) });
    render(<App initialPath="/signup" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Accounts here are made by invitation',
    );
  });
});

describe('the confirmation page', () => {
  it('spends the link on a press, not on opening the page', async () => {
    const api = fakeApi({
      'POST /api/auth/verify': {
        status: HTTP_STATUS.OK,
        body: { verified: 'signup', email: 'ana@harbor.test' },
      },
    });
    render(<App initialPath="/verify?token=tok-1" />);
    const button = await screen.findByRole('button', { name: 'Confirm my address' });
    expect(api.calls.some((call) => call.path === '/api/auth/verify')).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Your account is ready. Sign in with ana@harbor.test',
    );
    expect(api.calls.find((call) => call.path === '/api/auth/verify')?.body).toEqual({
      token: 'tok-1',
    });
  });

  it('says a spent link is spent', async () => {
    fakeApi({
      'POST /api/auth/verify': {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: API_ERROR.VALIDATION, message: 'This link has expired or was already used' },
      },
    });
    render(<App initialPath="/verify?token=old" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm my address' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('expired or was already used');
  });
});

describe('the invitation page', () => {
  const preview = {
    organizationName: 'Harbor IT',
    email: 'nia@harbor.test',
    role: 'user',
    invitedBy: 'ana',
    accountExists: false,
    signedInAsInvitee: false,
  };

  it('makes the account for a new address with a password, then opens the app', async () => {
    let signedIn = false;
    const api = fakeApi({
      'GET /api/auth/session': () => ({
        status: HTTP_STATUS.OK,
        body: signedIn ? signedInSession : { authenticated: false, mail: true },
      }),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'POST /api/auth/invitations/lookup': { status: HTTP_STATUS.OK, body: preview },
      'POST /api/auth/invitations/accept': () => {
        signedIn = true;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath="/invite?token=inv-1" />);
    expect(await screen.findByRole('heading', { name: 'Join Harbor IT' })).toBeInTheDocument();
    expect(screen.getByText('ana invited nia@harbor.test as user.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose a password'), {
      target: { value: 'violet-ferry-crossing-42' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join Harbor IT' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path === '/api/auth/invitations/accept')?.body).toEqual({
        token: 'inv-1',
        password: 'violet-ferry-crossing-42',
        displayName: '',
      });
    });
  });

  it('sends an existing account to sign in first, and back here', async () => {
    fakeApi({
      'POST /api/auth/invitations/lookup': {
        status: HTTP_STATUS.OK,
        body: { ...preview, accountExists: true },
      },
    });
    render(<App initialPath="/invite?token=inv-2" />);
    const link = await screen.findByRole('link', { name: 'Sign in as nia@harbor.test to accept' });
    expect(link).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/invite?token=inv-2')}`,
    );
  });

  it('says an invitation that is no longer open is so', async () => {
    fakeApi({
      'POST /api/auth/invitations/lookup': {
        status: HTTP_STATUS.BAD_REQUEST,
        body: {
          error: API_ERROR.VALIDATION,
          message: 'This invitation has expired, was revoked, or was already accepted',
        },
      },
    });
    render(<App initialPath="/invite?token=gone" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Ask whoever invited you');
  });
});
