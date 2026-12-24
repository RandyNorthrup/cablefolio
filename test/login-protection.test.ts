// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  LOGIN_MAX_FAILURES_PER_IP,
  RESET_MAX_FAILURES_PER_IP,
  RESET_REQUESTS_PER_ACCOUNT,
  RESET_REQUESTS_PER_IP,
} from '../shared/constants.ts';
import { checkResetRequestAllowed, recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import type { User } from '../shared/schemas/user.ts';

// Login protection (migration 0021): an account locks after a few failures
// against it from anywhere, a source locks after more, nothing locks
// everyone, reset mails and reset-token guesses are capped, a password set
// by someone else must be replaced before anything else, and the password
// policy is enforced on the Worker.

const ALICE_PASSWORD = 'alice-first-phrase-9';
const BOB_PASSWORD = 'bob-first-phrase-9';
const OTHER_IP = '203.0.113.50';

let owner: ApiClient;
let alice: User;

async function attempt(username: string, password: string, ip = '198.51.100.1'): Promise<Response> {
  return await call('/api/auth/login', {
    method: 'POST',
    json: { username, password },
    headers: { 'CF-Connecting-IP': ip },
  });
}

async function allowed(ip: string, username: string, now: number): Promise<boolean> {
  const decision = await checkResetRequestAllowed(env.DB, ip, username, now);
  return decision.allowed;
}

async function clearAttempts(): Promise<void> {
  await env.DB.prepare('DELETE FROM login_attempts').run();
}

beforeAll(async () => {
  await clearAttempts();
  owner = apiClient(await login());
  const added = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'lock-alice',
        email: '',
        role: 'user',
        password: ALICE_PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  alice = added.user;
  await owner(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'lock-bob',
        email: '',
        role: 'user',
        password: BOB_PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
});

beforeEach(async () => {
  await clearAttempts();
});

describe('lockouts', () => {
  it('locks one account after a few failures from anywhere, and nobody else', async () => {
    for (let index = 0; index < LOGIN_MAX_FAILURES_PER_ACCOUNT; index += 1) {
      const wrong = await attempt('Lock-Alice', 'not-her-password', `192.0.2.${String(index)}`);
      expect(wrong.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    }
    const locked = await attempt('lock-alice', ALICE_PASSWORD, OTHER_IP);
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(await locked.json()).toMatchObject({ error: API_ERROR.RATE_LIMITED });
    const bob = await attempt('lock-bob', BOB_PASSWORD, OTHER_IP);
    expect(bob.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('locks one source after more failures across accounts, and not another source', async () => {
    for (let index = 0; index < LOGIN_MAX_FAILURES_PER_IP; index += 1) {
      const wrong = await attempt(`ghost-${String(index)}`, 'no-such-password-1');
      expect(wrong.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    }
    const locked = await attempt('lock-bob', BOB_PASSWORD);
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const elsewhere = await attempt('lock-bob', BOB_PASSWORD, OTHER_IP);
    expect(elsewhere.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('never locks everyone: many failures spread over sources and accounts leave a fresh pair alone', async () => {
    const spread = LOGIN_MAX_FAILURES_PER_IP * 3;
    for (let index = 0; index < spread; index += 1) {
      await attempt(`ghost-${String(index)}`, 'no-such-password-1', `192.0.2.${String(index)}`);
    }
    const fine = await attempt(TEST_USERNAME, TEST_PASSWORD, OTHER_IP);
    expect(fine.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('caps reset-token guesses per source', async () => {
    for (let index = 0; index < RESET_MAX_FAILURES_PER_IP; index += 1) {
      const wrong = await call('/api/auth/reset', {
        method: 'POST',
        json: { token: `guess-${String(index)}`, password: 'a-perfectly-fine-phrase' },
        headers: { 'CF-Connecting-IP': OTHER_IP },
      });
      expect(wrong.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    const locked = await call('/api/auth/reset', {
      method: 'POST',
      json: { token: 'one-more', password: 'a-perfectly-fine-phrase' },
      headers: { 'CF-Connecting-IP': OTHER_IP },
    });
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const elsewhere = await call('/api/auth/reset', {
      method: 'POST',
      json: { token: 'one-more', password: 'a-perfectly-fine-phrase' },
    });
    expect(elsewhere.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('caps reset mails per account and per source', async () => {
    const now = nowSeconds();
    for (let index = 0; index < RESET_REQUESTS_PER_ACCOUNT; index += 1) {
      await recordAttempt(
        env.DB,
        {
          kind: 'reset_request',
          ip: `192.0.2.${String(index)}`,
          subject: 'Lock-Alice',
          success: true,
        },
        now,
      );
    }
    expect(await allowed(OTHER_IP, 'lock-alice', now)).toBe(false);
    expect(await allowed(OTHER_IP, 'lock-bob', now)).toBe(true);
    for (let index = 0; index < RESET_REQUESTS_PER_IP; index += 1) {
      await recordAttempt(
        env.DB,
        { kind: 'reset_request', ip: OTHER_IP, subject: `ghost-${String(index)}`, success: true },
        now,
      );
    }
    expect(await allowed(OTHER_IP, 'lock-bob', now)).toBe(false);
    expect(await allowed('192.0.2.99', 'lock-bob', now)).toBe(true);
  });
});

describe('a password set by someone else', () => {
  it('must be replaced before anything else works, then the account is free', async () => {
    const handover = 'handed-over-phrase-7';
    await owner(
      `/api/users/${alice.id}/password`,
      { method: 'POST', json: { password: handover } },
      HTTP_STATUS.NO_CONTENT,
    );
    const users = await owner<{ users: User[] }>('/api/users');
    expect(users.users.find((user) => user.id === alice.id)?.mustChangePassword).toBe(true);

    const signedIn = await attempt('lock-alice', handover);
    expect(signedIn.status).toBe(HTTP_STATUS.NO_CONTENT);
    const cookie = sessionTokenFrom(signedIn);
    const status = await call('/api/auth/session', { cookie });
    expect(await status.json()).toMatchObject({
      authenticated: true,
      passwordChangeRequired: true,
    });
    const held = await call('/api/clients', { cookie });
    expect(held.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await held.json()).toMatchObject({ error: API_ERROR.PASSWORD_CHANGE_REQUIRED });
    const heldWrite = await call('/api/clients', {
      method: 'POST',
      cookie,
      json: { name: 'Not yet' },
    });
    expect(heldWrite.status).toBe(HTTP_STATUS.FORBIDDEN);

    const changed = await call('/api/users/me/password', {
      method: 'POST',
      cookie,
      json: { currentPassword: handover, newPassword: ALICE_PASSWORD },
    });
    expect(changed.status).toBe(HTTP_STATUS.NO_CONTENT);
    const fresh = sessionTokenFrom(changed);
    const free = await call('/api/clients', { cookie: fresh });
    expect(free.status).toBe(HTTP_STATUS.OK);
    const after = await call('/api/auth/session', { cookie: fresh });
    expect(await after.json()).toMatchObject({ passwordChangeRequired: false });
  });

  it('is the default for a new account, and an admin can opt out for a handover in person', async () => {
    const { user: mustChange } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'lock-carol',
          email: '',
          role: 'user',
          password: 'carol-first-phrase-33',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(mustChange.mustChangePassword).toBe(true);
    const cookie = sessionTokenFrom(await attempt('lock-carol', 'carol-first-phrase-33'));
    const held = await call('/api/clients', { cookie });
    expect(held.status).toBe(HTTP_STATUS.FORBIDDEN);
    const { user: free } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'lock-dave',
          email: '',
          role: 'user',
          password: 'dave-first-phrase-33',
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(free.mustChangePassword).toBe(false);
  });
});

describe('the password policy on the Worker', () => {
  it('refuses a password containing the username, few distinct characters, digits, or a common word', async () => {
    const cases: [string, string][] = [
      ['has-lock-alice-inside', 'Must not contain the username'],
      ['aaaaaaaaaaaaaaab', 'Needs at least 4 different characters'],
      ['12345678901234567', 'Digits alone are too easy to guess'],
      ['MyPassword2026!!', 'Too common: contains "password"'],
    ];
    for (const [password, message] of cases) {
      const refused = await owner<{ message: string }>(
        `/api/users/${alice.id}/password`,
        { method: 'POST', json: { password } },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.message).toBe(message);
    }
    // The same rules on a create, on one's own change, and on a reset by token.
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: { username: 'lock-erin', email: '', role: 'user', password: 'lock-erin-is-me-2026' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const bobCookie = sessionTokenFrom(await attempt('lock-bob', BOB_PASSWORD));
    const same = await call('/api/users/me/password', {
      method: 'POST',
      cookie: bobCookie,
      json: { currentPassword: BOB_PASSWORD, newPassword: BOB_PASSWORD },
    });
    expect(same.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await same.json()).toMatchObject({
      message: 'The new password is the same as the current one',
    });
    const common = await call('/api/users/me/password', {
      method: 'POST',
      cookie: bobCookie,
      json: { currentPassword: BOB_PASSWORD, newPassword: 'qwertyqwertyqwerty' },
    });
    expect(common.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});
