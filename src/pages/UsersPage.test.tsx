// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS, PASSWORD_LENGTH } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, heldAnswer } from '../test-utils/fake-api.ts';
import {
  client,
  ownerUser as owner,
  signedInEmptyRoutes,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type { ApiToken } from '../../shared/schemas/api-token.ts';
import type { User } from '../../shared/schemas/user.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-03T00:00:00.000Z';
const ALICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BOB_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const alice: User = { ...owner, id: ALICE_ID, username: 'alice', role: 'admin', mfaEnabled: true };
const bob: User = {
  ...owner,
  id: BOB_ID,
  username: 'bob',
  email: 'bob@example.com',
  role: 'user',
  mustChangePassword: true,
};

function routes(users: readonly User[] = [owner, alice, bob]) {
  return {
    ...signedInEmptyRoutes(),
    'GET /api/users': { status: HTTP_STATUS.OK, body: { users } },
    'GET /api/audit': { status: HTTP_STATUS.OK, body: { events: [], truncated: false } },
  };
}

/** Open the add-account sheet and fill the username; returns the form. */
async function openAddAccount(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  const form = screen.getByRole('form', { name: 'Add account' });
  fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'carol' } });
  return form;
}

const MUST_SET = 'Must set their own password at first sign-in';

/**
 * Open a row's More panel, where everything but Edit and the exposure report
 * lives; left open if it already is (a confirm closing leaves it so).
 */
async function openMore(username: string): Promise<void> {
  const toggle = await screen.findByRole('button', { name: `More actions: ${username}` });
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(toggle);
  }
}

/** Behind a closed More the actions are in the page but hidden. */
const HIDDEN = { hidden: true } as const;

describe('UsersPage', () => {
  it('lists accounts with their roles and offers only the allowed actions', async () => {
    fakeApi(routes());
    render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('randy (you)');
    expect(rows[0]).toHaveTextContent('Owner');
    expect(rows[2]).toHaveTextContent('bob@example.com');
    // Nobody removes the owner, and one does not remove oneself.
    expect(
      screen.queryByRole('button', { name: 'Remove randy', ...HIDDEN }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit randy', ...HIDDEN })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove alice', ...HIDDEN })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Make owner: alice', ...HIDDEN }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Set password for bob', ...HIDDEN }),
    ).toBeInTheDocument();
    // Sessions and second factors: for anyone but the owner and oneself, and
    // the factor only when there is one to remove.
    expect(
      screen.queryByRole('button', { name: 'Sign out everywhere: randy', ...HIDDEN }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign out everywhere: alice', ...HIDDEN }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign out everywhere: bob', ...HIDDEN }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Remove second factor: alice', ...HIDDEN }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Remove second factor: bob', ...HIDDEN }),
    ).not.toBeInTheDocument();
  });

  it('keeps Edit and the exposure report on a row and the rest behind More, Remove last', async () => {
    fakeApi(routes());
    render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const [randy, , bobRow] = within(list).getAllByRole('listitem');
    if (randy === undefined || bobRow === undefined) {
      throw new Error('Expected three account rows');
    }
    // One's own row has nothing behind More, so it draws no More; it keeps
    // the room one takes, unseen and unannounced, so its report link stands
    // where every other row's does.
    expect(within(randy).getByRole('link', { name: 'Exposure report: randy' })).toBeVisible();
    expect(
      within(randy).queryByRole('button', { name: /^More actions/u, ...HIDDEN }),
    ).not.toBeInTheDocument();
    expect(within(randy).getByText('More').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(within(bobRow).getByText('More').closest('[aria-hidden="true"]')).toBeNull();
    // Edit and the report are on the row; the rest only once More is pressed.
    expect(within(bobRow).getByRole('button', { name: 'Edit bob' })).toBeVisible();
    expect(within(bobRow).getByRole('link', { name: 'Exposure report: bob' })).toBeVisible();
    expect(
      within(bobRow).queryByRole('button', { name: 'Set password for bob' }),
    ).not.toBeInTheDocument();
    const more = within(bobRow).getByRole('button', { name: 'More actions: bob' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = within(bobRow).getByRole('group', { name: 'More actions: bob' });
    expect(
      within(panel)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Set password for bob',
      'Sign out everywhere: bob',
      'API tokens: bob',
      'Make owner: bob',
      'Remove bob',
    ]);
    expect(within(panel).queryByRole('button', { name: 'Edit bob' })).not.toBeInTheDocument();
  });

  it('offers Make owner only on a staff account that sees every client', async () => {
    // The Worker refuses the other two (shared/roles.ts ownershipRefusal):
    // a portal sign-in is never the owner, and the owner is never limited.
    const portal: User = {
      ...bob,
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      username: 'dana',
      role: 'client',
      clientScope: client.id,
    };
    const limited: User = { ...alice, id: BOB_ID, username: 'erin', clientScope: client.id };
    fakeApi(routes([owner, alice, portal, limited]));
    render(<App initialPath="/users" />);
    await screen.findByRole('list', { name: 'Accounts' });
    expect(
      screen.getByRole('button', { name: 'Make owner: alice', ...HIDDEN }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit dana' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Make owner: dana', ...HIDDEN }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit erin' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Make owner: erin', ...HIDDEN }),
    ).not.toBeInTheDocument();
  });

  it('shows a display name over the username, and a title beside it', async () => {
    fakeApi(routes([owner, { ...alice, displayName: 'Alice Adams', title: 'Field lead' }]));
    render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[1]).toHaveTextContent('Alice Adams alice · Field lead');
    expect(rows[0]).not.toHaveTextContent('·');
  });

  it('shows whose second factor is on and who still has to set a password', async () => {
    fakeApi(routes());
    render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const [randy, aliceRow, bobRow] = within(list).getAllByRole('listitem');
    expect(randy).not.toHaveTextContent('Second factor on');
    expect(randy).not.toHaveTextContent('Must set password');
    expect(aliceRow).toHaveTextContent('Second factor on');
    expect(aliceRow).not.toHaveTextContent('Must set password');
    expect(bobRow).toHaveTextContent('Must set password');
    expect(bobRow).not.toHaveTextContent('Second factor on');
  });

  it('signs someone out everywhere after a confirmation and says how many sessions ended', async () => {
    const api = fakeApi({
      ...routes(),
      [`DELETE /api/users/${BOB_ID}/sessions`]: { status: HTTP_STATUS.OK, body: { revoked: 2 } },
    });
    render(<App initialPath="/users" />);
    await openMore('bob');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere: bob' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Sign bob out everywhere?' });
    expect(confirm).toHaveTextContent('signed out on every device');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('Ended 2 sessions')).toBeInTheDocument();
    expect(
      api.calls.some(
        (call) => call.method === 'DELETE' && call.path === `/api/users/${BOB_ID}/sessions`,
      ),
    ).toBe(true);
    expect(screen.queryByRole('group', { name: /Confirm/u })).not.toBeInTheDocument();
  });

  it('counts one session and none in words, and keeps the confirm open on a failure', async () => {
    fakeApi({
      ...routes(),
      [`DELETE /api/users/${BOB_ID}/sessions`]: { status: HTTP_STATUS.OK, body: { revoked: 1 } },
      [`DELETE /api/users/${ALICE_ID}/sessions`]: { status: HTTP_STATUS.OK, body: { revoked: 0 } },
    });
    render(<App initialPath="/users" />);
    await openMore('bob');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere: bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('Ended 1 session')).toBeInTheDocument();
    await openMore('alice');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere: alice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('No sessions to end')).toBeInTheDocument();

    fakeApi({
      ...routes(),
      [`DELETE /api/users/${BOB_ID}/sessions`]: {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: API_ERROR.FORBIDDEN, message: "The owner's sessions are the owner's" },
      },
    });
    await openMore('bob');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere: bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Sign bob out everywhere?' });
    expect(await within(confirm).findByRole('alert')).toHaveTextContent("the owner's");
  });

  it("removes someone's second factor after a confirmation", async () => {
    const api = fakeApi({
      ...routes(),
      [`DELETE /api/users/${ALICE_ID}/mfa`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath="/users" />);
    await openMore('alice');
    fireEvent.click(screen.getByRole('button', { name: 'Remove second factor: alice' }));
    const confirm = screen.getByRole('group', {
      name: 'Confirm: Remove the second factor of alice?',
    });
    expect(confirm).toHaveTextContent('lost their phone and their recovery codes');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove second factor' }));
    expect(await screen.findByText('Second factor removed')).toBeInTheDocument();
    expect(
      api.calls.some(
        (call) => call.method === 'DELETE' && call.path === `/api/users/${ALICE_ID}/mfa`,
      ),
    ).toBe(true);
  });

  it('lists the accounts once it can name the clients they are limited to', async () => {
    const clients = heldAnswer({ clients: [client] });
    const users = [owner, { ...bob, clientScope: client.id }];
    fakeApi({ ...routes(users), 'GET /api/clients': clients.handler });
    render(<App initialPath="/users" />);
    // The count is there as soon as the accounts are; the clients are still on their way.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^People/u }).parentElement).toHaveTextContent(
        '2',
      );
    });
    expect(screen.getByText('Loading accounts…')).toBeInTheDocument();
    clients.release();
    const list = await screen.findByRole('list', { name: 'Accounts' });
    expect(within(list).getByText(`Limited to ${client.name}`)).toBeInTheDocument();
  });

  it('limits an account to one client from the edit sheet and shows the limit in the list', async () => {
    const limited: User = { ...bob, clientScope: client.id };
    const api = fakeApi({
      ...routes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [client] } },
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [owner, alice, limited] } },
      'PATCH /api/users/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee': {
        status: HTTP_STATUS.OK,
        body: { user: limited },
      },
    });
    render(<App initialPath="/users" />);
    const list = await screen.findByRole('list', { name: 'Accounts' });
    expect(within(list).getByText(`Limited to ${client.name}`)).toBeInTheDocument();
    expect(within(list).queryAllByText(/^Limited to/u)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Edit bob' }));
    const editForm = screen.getByRole('form', { name: 'Save account' });
    const scope = within(editForm).getByLabelText<HTMLSelectElement>('Limited to');
    expect(scope.value).toBe(client.id);
    expect(within(scope).getByRole('option', { name: 'Every client' })).toBeInTheDocument();
    fireEvent.change(scope, { target: { value: '' } });
    fireEvent.submit(editForm);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        email: 'bob@example.com',
        role: 'user',
        clientScope: null,
      });
    });
  });

  it('lets a manager grant a field account the reveal, and offers it to no other role', async () => {
    const tech: User = { ...bob, role: 'field' };
    const api = fakeApi({
      ...routes([owner, alice, tech]),
      'PATCH /api/users/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee': {
        status: HTTP_STATUS.OK,
        body: { user: { ...tech, revealGranted: true } },
      },
    });
    render(<App initialPath="/users" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit bob' }));
    const editForm = screen.getByRole('form', { name: 'Save account' });
    const grant = within(editForm).getByRole('checkbox', { name: 'May reveal stored secrets' });
    expect(grant).not.toBeChecked();
    expect(within(editForm).getByText(/Every reveal is in the audit log/u)).toBeInTheDocument();
    fireEvent.click(grant);
    fireEvent.submit(editForm);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        email: 'bob@example.com',
        role: 'field',
        clientScope: null,
        revealGranted: true,
      });
    });
    // Moved to a user, the account carries no grant and the form no longer offers one.
    fireEvent.click(screen.getByRole('button', { name: 'Edit bob' }));
    const again = screen.getByRole('form', { name: 'Save account' });
    fireEvent.change(within(again).getByLabelText('Role'), { target: { value: 'user' } });
    expect(
      within(again).queryByRole('checkbox', { name: 'May reveal stored secrets' }),
    ).not.toBeInTheDocument();
  });

  it('adds an account with a generated first password', async () => {
    const api = fakeApi({
      ...routes(),
      'POST /api/users': { status: HTTP_STATUS.CREATED, body: { user: { ...bob, id: ALICE_ID } } },
    });
    render(<App initialPath="/users" />);
    const form = await openAddAccount();
    fireEvent.change(within(form).getByLabelText('Email'), {
      target: { value: 'carol@example.com' },
    });
    fireEvent.submit(form);
    expect(within(form).getByLabelText('Role')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'user' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Generate a password' }));
    const password = within(form).getByLabelText<HTMLInputElement>('First password');
    expect(password.value).toMatch(/^[A-Za-z0-9]+$/u);
    // The first password is a handover: by default they replace it at first sign-in.
    expect(within(form).getByRole('checkbox', { name: MUST_SET })).toBeChecked();
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        username: 'carol',
        email: 'carol@example.com',
        role: 'user',
        mustChangePassword: true,
      });
    });
    const sent = api.calls.find((call) => call.method === 'POST')?.body as { password: string };
    expect(sent.password).toHaveLength(PASSWORD_LENGTH);
  });

  it('lets the first password stand when the box is unchecked', async () => {
    const api = fakeApi({
      ...routes(),
      'POST /api/users': { status: HTTP_STATUS.CREATED, body: { user: { ...bob, id: ALICE_ID } } },
    });
    render(<App initialPath="/users" />);
    const form = await openAddAccount();
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'user' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Generate a password' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: MUST_SET }));
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        username: 'carol',
        mustChangePassword: false,
      });
    });
  });

  it('removes an account after a confirmation', async () => {
    const api = fakeApi({
      ...routes(),
      [`DELETE /api/users/${BOB_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath="/users" />);
    await openMore('bob');
    fireEvent.click(screen.getByRole('button', { name: 'Remove bob' }));
    expect(screen.getByRole('group', { name: 'Confirm: Remove bob?' })).toHaveTextContent(
      'will no longer be able to sign in',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE' && call.path.endsWith(BOB_ID))).toBe(
        true,
      );
    });
  });

  it('hands ownership on, sets a password, and edits an account', async () => {
    const api = fakeApi({
      ...routes(),
      'POST /api/users/transfer': { status: HTTP_STATUS.NO_CONTENT },
      [`POST /api/users/${BOB_ID}/password`]: { status: HTTP_STATUS.NO_CONTENT },
      [`PATCH /api/users/${BOB_ID}`]: { status: HTTP_STATUS.OK, body: { user: bob } },
    });
    render(<App initialPath="/users" />);
    await openMore('alice');
    fireEvent.click(screen.getByRole('button', { name: 'Make owner: alice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.path.endsWith('/transfer'))?.body).toEqual({
        userId: ALICE_ID,
      });
    });

    await openMore('bob');
    fireEvent.click(screen.getByRole('button', { name: 'Set password for bob' }));
    const passwordForm = screen.getByRole('form', { name: 'Set password' });
    fireEvent.click(within(passwordForm).getByRole('button', { name: 'Generate a password' }));
    fireEvent.submit(passwordForm);
    await waitFor(() => {
      const sent = api.calls.find((call) => call.path.endsWith('/password'))?.body as {
        password: string;
      };
      expect(sent.password).toHaveLength(PASSWORD_LENGTH);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit bob' }));
    const editForm = screen.getByRole('form', { name: 'Save account' });
    fireEvent.change(within(editForm).getByLabelText('Email'), {
      target: { value: 'bob@work.example' },
    });
    fireEvent.change(within(editForm).getByLabelText('Role'), { target: { value: 'admin' } });
    fireEvent.submit(editForm);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        email: 'bob@work.example',
        role: 'admin',
        clientScope: null,
      });
    });
  });

  it('shows someone’s API tokens from their row and revokes one after a confirm', async () => {
    const token: ApiToken = {
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      name: 'Bob’s script',
      prefix: 'pm_bobbo',
      scope: 'write',
      expiresAt: null,
      lastUsedAt: null,
      createdAt: AT,
      revokedAt: null,
    };
    const state = { tokens: [token] };
    const api = fakeApi({
      ...routes(),
      [`GET /api/users/${BOB_ID}/tokens`]: () => ({
        status: HTTP_STATUS.OK,
        body: { tokens: state.tokens },
      }),
      [`DELETE /api/users/${BOB_ID}/tokens/${token.id}`]: () => {
        state.tokens = [{ ...token, revokedAt: AT }];
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath="/users" />);
    // The owner's own row offers no token button: one's own are on the API page.
    await openMore('bob');
    expect(
      screen.queryByRole('button', { name: 'API tokens: randy', ...HIDDEN }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'API tokens: bob' }));
    const sheet = screen.getByRole('dialog', { name: 'API tokens of bob' });
    const list = await within(sheet).findByRole('list', { name: 'API tokens of bob' });
    expect(list).toHaveTextContent('Bob’s script');
    expect(list).toHaveTextContent('pm_bobbo…');
    fireEvent.click(within(list).getByRole('button', { name: 'Revoke Bob’s script' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Revoke Bob’s script?' });
    expect(confirm).toHaveTextContent('bob’s token');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke' }));
    expect(await screen.findByText('Token revoked')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    await waitFor(() => {
      expect(
        within(sheet).queryByRole('button', { name: 'Revoke Bob’s script' }),
      ).not.toBeInTheDocument();
    });
    expect(within(sheet).getByRole('list', { name: 'API tokens of bob' })).toHaveTextContent(
      'Revoked',
    );
  });

  it('turns a user away', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, userId: BOB_ID, username: 'bob', role: 'user' },
      },
    });
    render(<App initialPath="/users" />);
    expect(
      await screen.findByText(/^Only the owner, or an admin not limited to one client,/u),
    ).toBeInTheDocument();
  });
});
