// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { createResetToken, getAccountByUsername } from '../worker/db/users.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import { createSite } from './site.ts';
import type { User } from '../shared/schemas/user.ts';

// Accounts and roles against the real Worker: the configured login becomes
// the owner, admins manage accounts, users cannot delete a client or a
// property, passwords change (and sign other sessions out), ownership moves.

const ADMIN_PASSWORD = 'admin-secret-phrase-1';
const USER_PASSWORD = 'user-secret-phrase-1';

let ownerCookie = '';
let owner: ApiClient;
let admin: User;
let member: User;

async function signIn(username: string, password: string): Promise<string> {
  const response = await call('/api/auth/login', { method: 'POST', json: { username, password } });
  expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
  return sessionTokenFrom(response);
}

async function addAccount(username: string, role: 'admin' | 'user', password: string) {
  const { user } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username,
        email: `${username}@example.com`,
        role,
        password,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return user;
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  admin = await addAccount('alice', 'admin', ADMIN_PASSWORD);
  member = await addAccount('bob', 'user', USER_PASSWORD);
});

describe('accounts', () => {
  it('seeds the owner from the configured login and lists everyone by role', async () => {
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.map((user) => [user.username, user.role])).toEqual([
      [TEST_USERNAME, 'owner'],
      ['alice', 'admin'],
      ['bob', 'user'],
    ]);
    const me = await call('/api/auth/session', { cookie: ownerCookie });
    expect(await me.json()).toMatchObject({ role: 'owner', username: TEST_USERNAME });
  });

  it('refuses a taken username and a weak password', async () => {
    const taken = await owner<{ message: string }>(
      '/api/users',
      {
        method: 'POST',
        json: { username: 'ALICE', email: '', role: 'user', password: USER_PASSWORD },
      },
      HTTP_STATUS.CONFLICT,
    );
    expect(taken.message).toBe('That username is taken');
    await owner(
      '/api/users',
      { method: 'POST', json: { username: 'carol', email: '', role: 'user', password: 'short' } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('keeps account management away from users', async () => {
    const cookie = await signIn('bob', USER_PASSWORD);
    const asUser = apiClient(cookie);
    const listing = await call('/api/users', { cookie });
    expect(listing.status).toBe(HTTP_STATUS.FORBIDDEN);
    await asUser(
      '/api/users',
      {
        method: 'POST',
        json: { username: 'dan', email: '', role: 'user', password: USER_PASSWORD },
      },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('lets a user build and edit but not delete a client or a property', async () => {
    const asUser = apiClient(await signIn('bob', USER_PASSWORD));
    const site = await createSite(asUser, { client: 'Bob Co' });
    await asUser(`/api/clients/${site.client}`, { method: 'PATCH', json: { name: 'Bob & Co' } });
    const refused = await asUser<{ message: string }>(
      `/api/clients/${site.client}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.message).toBe('Only an admin or the owner can delete a client');
    await asUser(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    // Rooms and below are theirs to remove.
    await asUser(`/api/rooms/${site.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const asAdmin = apiClient(await signIn('alice', ADMIN_PASSWORD));
    await asAdmin(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('never removes the owner or oneself; admins remove admins and users', async () => {
    const asAdmin = apiClient(await signIn('alice', ADMIN_PASSWORD));
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    const refused = await asAdmin<{ message: string }>(
      `/api/users/${ownerRecord?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.message).toBe('The owner cannot be removed; transfer ownership first');
    await asAdmin(`/api/users/${admin.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    const other = await addAccount('erin', 'admin', ADMIN_PASSWORD);
    await asAdmin(`/api/users/${other.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await asAdmin(`/api/users/${other.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('changes an email or role, but not the owner account', async () => {
    const { user } = await owner<{ user: User }>(`/api/users/${member.id}`, {
      method: 'PATCH',
      json: { email: 'bob@work.example' },
    });
    expect(user.email).toBe('bob@work.example');
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    const asAdmin = apiClient(await signIn('alice', ADMIN_PASSWORD));
    await asAdmin(
      `/api/users/${ownerRecord?.id ?? ''}`,
      { method: 'PATCH', json: { email: 'x@example.com' } },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('limits an account to one client, only a real one, and lifts the limit again', async () => {
    const site = await createSite(owner, { client: 'Scoped Co' });
    const { user: limited } = await owner<{ user: User }>(`/api/users/${member.id}`, {
      method: 'PATCH',
      json: { clientScope: site.client },
    });
    expect(limited.clientScope).toBe(site.client);
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.find((user) => user.id === member.id)?.clientScope).toBe(site.client);
    // The scope holds on the wire: the limited account reaches its client and
    // nothing else — the dashboard counts that one client, and the accounts
    // route stays refused.
    const asBob = apiClient(await signIn('bob', USER_PASSWORD));
    await asBob(`/api/clients/${site.client}`);
    const { clients } = await asBob<{ clients: number }>('/api/overview');
    expect(clients).toBe(1);
    await asBob('/api/users', {}, HTTP_STATUS.FORBIDDEN);
    // A client that does not exist cannot be a scope.
    const missing = await owner<{ message: string }>(
      `/api/users/${member.id}`,
      { method: 'PATCH', json: { clientScope: '00000000-0000-4000-8000-000000000000' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(missing.message).toContain('does not exist');
    const { user: lifted } = await owner<{ user: User }>(`/api/users/${member.id}`, {
      method: 'PATCH',
      json: { clientScope: null },
    });
    expect(lifted.clientScope).toBeNull();
    await asBob('/api/overview');
  });

  it('changes a password with the current one and signs the other sessions out', async () => {
    const first = await signIn('bob', USER_PASSWORD);
    const second = await signIn('bob', USER_PASSWORD);
    const wrong = await call('/api/users/me/password', {
      method: 'POST',
      cookie: first,
      json: { currentPassword: 'not-it', newPassword: 'new-phrase-for-b-1234' },
    });
    expect(wrong.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const changed = await call('/api/users/me/password', {
      method: 'POST',
      cookie: first,
      json: { currentPassword: USER_PASSWORD, newPassword: 'new-phrase-for-b-1234' },
    });
    expect(changed.status).toBe(HTTP_STATUS.NO_CONTENT);
    // The session that changed it carries on with a fresh cookie; the other is out.
    const fresh = sessionTokenFrom(changed);
    const withFresh = await call('/api/clients', { cookie: fresh });
    expect(withFresh.status).toBe(HTTP_STATUS.OK);
    const withSecond = await call('/api/clients', { cookie: second });
    expect(withSecond.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const withFirst = await call('/api/clients', { cookie: first });
    expect(withFirst.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await signIn('bob', 'new-phrase-for-b-1234');
  });

  it('lets an admin set a password for a user, never for the owner', async () => {
    const asAdmin = apiClient(await signIn('alice', ADMIN_PASSWORD));
    await asAdmin(
      `/api/users/${member.id}/password`,
      { method: 'POST', json: { password: USER_PASSWORD } },
      HTTP_STATUS.NO_CONTENT,
    );
    const cookie = await signIn('bob', USER_PASSWORD);
    expect(cookie).not.toBe('');
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    await asAdmin(
      `/api/users/${ownerRecord?.id ?? ''}/password`,
      { method: 'POST', json: { password: USER_PASSWORD } },
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('resets a password by one-time token, which also signs the account out', async () => {
    const unavailable = await call('/api/auth/reset/request', {
      method: 'POST',
      json: { username: 'bob' },
    });
    expect(unavailable.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await unavailable.text()).toContain('ask an admin');
    const before = await signIn('bob', USER_PASSWORD);
    const { user: bob } = await owner<{ user: User }>(`/api/users/${member.id}`, {
      method: 'PATCH',
      json: { email: 'bob@work.example' },
    });
    const token = await createResetToken(env.DB, bob, nowSeconds());
    const reset = await call('/api/auth/reset', {
      method: 'POST',
      json: { token, password: 'reset-phrase-one-1' },
    });
    expect(reset.status).toBe(HTTP_STATUS.NO_CONTENT);
    const withBefore = await call('/api/clients', { cookie: before });
    expect(withBefore.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const again = await call('/api/auth/reset', {
      method: 'POST',
      json: { token, password: 'reset-phrase-two-2' },
    });
    expect(again.status).toBe(HTTP_STATUS.BAD_REQUEST);
    await signIn('bob', 'reset-phrase-one-1');
  });

  it('spends a reset link on one of two requests that present it at once', async () => {
    const { user: bob } = await owner<{ user: User }>(`/api/users/${member.id}`, {
      method: 'PATCH',
      json: { email: 'bob@work.example' },
    });
    const token = await createResetToken(env.DB, bob, nowSeconds());
    const phrases = ['reset-phrase-one-1', 'reset-phrase-other-2'];
    const answers = await Promise.all(
      phrases.map(
        async (password) =>
          await call('/api/auth/reset', { method: 'POST', json: { token, password } }),
      ),
    );
    const won = answers.findIndex((answer) => answer.status === HTTP_STATUS.NO_CONTENT);
    expect(answers.map((answer) => answer.status).toSorted((a, b) => a - b)).toEqual([
      HTTP_STATUS.NO_CONTENT,
      HTTP_STATUS.BAD_REQUEST,
    ]);
    // The one that spent it set the password; the other changed nothing.
    await signIn('bob', phrases[won] ?? '');
  });

  it('transfers ownership, and only the owner can', async () => {
    const asAdmin = apiClient(await signIn('alice', ADMIN_PASSWORD));
    await asAdmin(
      '/api/users/transfer',
      { method: 'POST', json: { userId: member.id } },
      HTTP_STATUS.FORBIDDEN,
    );
    await owner(
      '/api/users/transfer',
      { method: 'POST', json: { userId: admin.id } },
      HTTP_STATUS.NO_CONTENT,
    );
    const { users } = await asAdmin<{ users: User[] }>('/api/users');
    expect(users.map((user) => [user.username, user.role])).toEqual([
      ['alice', 'owner'],
      [TEST_USERNAME, 'admin'],
      ['bob', 'user'],
    ]);
    // The former owner is an admin now and cannot take it back alone.
    await owner(
      '/api/users/transfer',
      { method: 'POST', json: { userId: admin.id } },
      HTTP_STATUS.FORBIDDEN,
    );
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    await asAdmin(
      '/api/users/transfer',
      { method: 'POST', json: { userId: ownerRecord?.id ?? '' } },
      HTTP_STATUS.NO_CONTENT,
    );
    const restored = await login();
    expect(restored).not.toBe('');
    expect(TEST_PASSWORD).not.toBe('');
  });

  it('never hands ownership to a limited account, until its limit is lifted', async () => {
    const site = await createSite(owner, { client: 'Owner Scope Co' });
    await owner(`/api/users/${admin.id}`, {
      method: 'PATCH',
      json: { clientScope: site.client },
    });
    const refused = await owner<{ message: string }>(
      '/api/users/transfer',
      { method: 'POST', json: { userId: admin.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toContain('limited to one client');
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.map((user) => [user.username, user.role, user.clientScope])).toEqual([
      [TEST_USERNAME, 'owner', null],
      ['alice', 'admin', site.client],
      ['bob', 'user', null],
    ]);
    // Lifted on purpose (its own audited change), the same transfer goes through.
    await owner(`/api/users/${admin.id}`, { method: 'PATCH', json: { clientScope: null } });
    await owner(
      '/api/users/transfer',
      { method: 'POST', json: { userId: admin.id } },
      HTTP_STATUS.NO_CONTENT,
    );
    const asOwner = apiClient(await signIn('alice', ADMIN_PASSWORD));
    const after = await asOwner<{ users: User[] }>('/api/users');
    expect(after.users.find((user) => user.id === admin.id)).toMatchObject({
      role: 'owner',
      clientScope: null,
    });
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    await asOwner(
      '/api/users/transfer',
      { method: 'POST', json: { userId: ownerRecord?.id ?? '' } },
      HTTP_STATUS.NO_CONTENT,
    );
  });

  it('lets anyone set their own email address, and only a real one', async () => {
    const cookie = await signIn('alice', ADMIN_PASSWORD);
    const asUser = apiClient(cookie);
    const { user } = await asUser<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { email: 'alice@home.example', currentPassword: ADMIN_PASSWORD },
    });
    expect(user.email).toBe('alice@home.example');
    await asUser(
      '/api/users/me',
      { method: 'PATCH', json: { email: 'not-an-email' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const status = await call('/api/auth/session', { cookie });
    expect(await status.json()).toMatchObject({ email: 'alice@home.example' });
  });
});
