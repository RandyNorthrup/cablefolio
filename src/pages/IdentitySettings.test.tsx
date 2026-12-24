// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { leaveFor } from '../auth/leave.ts';
import { resetOfflineState, setOfflineState } from '../offline/state.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import {
  noFieldSeats,
  organizationFixture,
  ownerUser,
  signedInEmptyRoutes,
  signedInSession,
  unbilledFixture,
} from '../test-utils/fixtures.ts';
import type { Invitation } from '../../shared/schemas/invitation.ts';

// The signed-in side of identity, as the app draws it: the linked Google and
// Microsoft sign-ins on Security, invitations and staff seats on Accounts, the
// organization switcher in the account menu, and the address and organizations
// on Profile.

vi.mock('../auth/leave.ts', () => ({ leaveFor: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(leaveFor).mockReset();
});

const OTHER_ORGANIZATION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

function open(path: string, session: Record<string, unknown>, routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, ...session } },
    'GET /api/users/me': { status: HTTP_STATUS.OK, body: { user: ownerUser } },
    'GET /api/users/me/sessions': { status: HTTP_STATUS.OK, body: { sessions: [] } },
    'GET /api/users/me/mfa': {
      status: HTTP_STATUS.OK,
      body: { enabled: false, recoveryCodesLeft: 0 },
    },
    ...routes,
  });
  render(<App initialPath={path} />);
  return api;
}

describe('linked sign-ins on Security', () => {
  it('lists each provider set up here, links one by leaving for it, and unlinks another', async () => {
    let linked = [
      { provider: 'google', email: 'randy@gmail.example', createdAt: '2026-11-01T00:00:00.000Z' },
    ];
    const api = open(
      '/security',
      { providers: ['google', 'microsoft'], credentials: true },
      {
        'GET /api/users/me/identities': () => ({
          status: HTTP_STATUS.OK,
          body: { identities: linked, password: true },
        }),
        'DELETE /api/users/me/identities/google': () => {
          linked = [];
          return { status: HTTP_STATUS.NO_CONTENT };
        },
        'POST /api/auth/oidc/microsoft/start': {
          status: HTTP_STATUS.OK,
          body: { url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=s' },
        },
      },
    );
    const rows = await screen.findByRole('list', { name: 'Linked sign-ins' });
    expect(within(rows).getByText('Linked as randy@gmail.example')).toBeInTheDocument();
    fireEvent.click(within(rows).getByRole('button', { name: 'Link Microsoft' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(
        'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=s',
      );
    });
    expect(api.calls.find((call) => call.path === '/api/auth/oidc/microsoft/start')?.body).toEqual({
      intent: 'link',
    });
    fireEvent.click(within(rows).getByRole('button', { name: 'Unlink Google' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('says why the last way in cannot be unlinked, and how a link came back', async () => {
    open(
      '/security?oidc=linked_elsewhere&provider=google',
      { providers: ['google'], credentials: true },
      {
        'GET /api/users/me/identities': {
          status: HTTP_STATUS.OK,
          body: {
            identities: [{ provider: 'google', email: '', createdAt: '2026-11-01T00:00:00.000Z' }],
            password: false,
          },
        },
        'DELETE /api/users/me/identities/google': {
          status: HTTP_STATUS.BAD_REQUEST,
          body: { error: API_ERROR.VALIDATION, message: 'This is your only way to sign in.' },
        },
      },
    );
    expect(
      await screen.findByText('This Google sign-in is linked to another account.'),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink Google' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    expect(await screen.findByText('This is your only way to sign in.')).toBeInTheDocument();
  });

  it('draws no section where no provider is set up', async () => {
    const api = open('/security', { providers: [] }, {});
    expect(await screen.findByRole('heading', { level: 1, name: 'Security' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Google and Microsoft sign-in' }),
    ).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.path === '/api/users/me/identities')).toBe(false);
  });
});

describe('invitations and seats on Accounts', () => {
  const waiting: Invitation = {
    id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    email: 'nia@harbor.test',
    role: 'user',
    clientScope: null,
    invitedByUsername: 'randy',
    state: 'open',
    expiresAt: '2026-11-20T00:00:00.000Z',
    createdAt: '2026-11-13T00:00:00.000Z',
    updatedAt: '2026-11-13T00:00:00.000Z',
  };

  it('lists the open invitations with the seats, sends one again, and invites by email', async () => {
    const api = open(
      '/users',
      { mail: true },
      {
        'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } },
        'GET /api/invitations': { status: HTTP_STATUS.OK, body: { invitations: [waiting] } },
        'GET /api/organization': {
          status: HTTP_STATUS.OK,
          body: {
            organization: organizationFixture({
              id: OTHER_ORGANIZATION,
              name: 'Harbor IT',
              tier: 'pro',
              trialEndsAt: '2026-11-27T00:00:00.000Z',
              seats: { used: 2, cap: 5, max: 5, field: noFieldSeats },
              features: [],
              billing: { ...unbilledFixture, standing: 'trial' },
            }),
          },
        },
        [`POST /api/invitations/${waiting.id}/resend`]: {
          status: HTTP_STATUS.OK,
          body: { invitation: waiting },
        },
        'POST /api/invitations': { status: HTTP_STATUS.CREATED, body: { invitation: waiting } },
      },
    );
    expect(
      await screen.findByText(/2 of 5 staff seats used · Pro trial until/u),
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Invitations' });
    expect(within(list).getByText('nia@harbor.test')).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Send again: nia@harbor.test' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === `/api/invitations/${waiting.id}/resend`)).toBe(
        true,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'bo@harbor.test' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'admin' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.path === '/api/invitations' && call.method === 'POST')?.body,
      ).toEqual({
        email: 'bo@harbor.test',
        role: 'admin',
        clientScope: null,
      });
    });
  });

  it('says invitations need mail where it is not set up', async () => {
    open(
      '/users',
      { mail: false },
      { 'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } } },
    );
    expect(
      await screen.findByText(/Invitations are sent by email, which is not set up on this server/u),
    ).toBeInTheDocument();
  });
});

describe('the organization switcher', () => {
  it('shows only with more than one organization, and moves the session then starts afresh', async () => {
    const api = open(
      '/',
      {
        organizationId: DEFAULT_ORGANIZATION_ID,
        organizations: [
          { id: DEFAULT_ORGANIZATION_ID, name: 'Default organization' },
          { id: OTHER_ORGANIZATION, name: 'Harbor IT' },
        ],
      },
      { 'POST /api/users/me/organizations/switch': { status: HTTP_STATUS.NO_CONTENT } },
    );
    fireEvent.click(await screen.findByRole('button', { name: /Account:/u }));
    const group = await screen.findByRole('group', { name: 'Organization' });
    expect(within(group).getByRole('button', { name: 'Default organization' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    fireEvent.click(within(group).getByRole('button', { name: 'Harbor IT' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('/');
    });
    expect(
      api.calls.find((call) => call.path === '/api/users/me/organizations/switch')?.body,
    ).toEqual({
      organizationId: OTHER_ORGANIZATION,
    });
  });

  it('waits while changes are queued, since switching clears the offline copy', async () => {
    open(
      '/',
      {
        organizations: [
          { id: DEFAULT_ORGANIZATION_ID, name: 'Default organization' },
          { id: OTHER_ORGANIZATION, name: 'Harbor IT' },
        ],
      },
      {},
    );
    fireEvent.click(await screen.findByRole('button', { name: /Account:/u }));
    const group = await screen.findByRole('group', { name: 'Organization' });
    expect(within(group).getByRole('button', { name: 'Harbor IT' })).toBeEnabled();
    act(() => {
      setOfflineState({ queued: 2 });
    });
    expect(within(group).getByRole('button', { name: 'Harbor IT' })).toBeDisabled();
    expect(within(group).getByText(/Changes are waiting to be sent/u)).toBeInTheDocument();
    resetOfflineState();
  });

  it('is not drawn for someone in one organization', async () => {
    open(
      '/',
      { organizations: [{ id: DEFAULT_ORGANIZATION_ID, name: 'Default organization' }] },
      {},
    );
    fireEvent.click(await screen.findByRole('button', { name: /Account:/u }));
    await screen.findByRole('link', { name: 'Profile' });
    expect(screen.queryByRole('group', { name: 'Organization' })).not.toBeInTheDocument();
  });
});

describe('the address and the organizations on Profile', () => {
  it('offers a link to confirm an unconfirmed address, and lets a member leave an organization they do not own', async () => {
    const api = open(
      '/profile',
      {
        mail: true,
        emailVerified: false,
        organizations: [
          { id: DEFAULT_ORGANIZATION_ID, name: 'Default organization' },
          { id: OTHER_ORGANIZATION, name: 'Harbor IT' },
        ],
      },
      {
        'GET /api/users/me': {
          status: HTTP_STATUS.OK,
          body: { user: { ...ownerUser, email: 'randy@harbor.test' } },
        },
        'POST /api/users/me/email/verification': { status: HTTP_STATUS.NO_CONTENT },
        'GET /api/users/me/organizations': {
          status: HTTP_STATUS.OK,
          body: {
            organizations: [
              {
                organizationId: DEFAULT_ORGANIZATION_ID,
                name: 'Default organization',
                role: 'owner',
                current: true,
              },
              {
                organizationId: OTHER_ORGANIZATION,
                name: 'Harbor IT',
                role: 'user',
                current: false,
              },
            ],
          },
        },
        [`DELETE /api/users/me/organizations/${OTHER_ORGANIZATION}`]: {
          status: HTTP_STATUS.NO_CONTENT,
        },
      },
    );
    // What the first confirmation takes away is said before it is asked for.
    expect(
      await screen.findByText(
        /^randy@harbor\.test is not confirmed yet\. .*removes API tokens and Google or Microsoft sign-ins/u,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send a confirmation link' }));
    expect(await screen.findByRole('button', { name: 'Link sent' })).toBeDisabled();
    const list = screen.getByRole('list', { name: 'Your organizations' });
    expect(
      within(list).queryByRole('button', { name: 'Leave Default organization' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Leave Harbor IT' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
