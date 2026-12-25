// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  LOGIN_MAX_FAILURES_PER_IP,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from '../shared/constants.ts';
import { API_SECURITY_HEADERS } from '../worker/http/security-headers.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { call, login, sessionTokenFrom } from './helpers.ts';

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
});

describe('POST /api/auth/login', () => {
  it('sets a hardened session cookie on success and records the attempt', async () => {
    const response = await call('/api/auth/login', {
      method: 'POST',
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
    const cookie = response.headers.get('Set-Cookie') ?? '';
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain(`Max-Age=${String(SESSION_MAX_AGE_SECONDS)}`);
    // The test origin is plain http, so Secure must be absent here and
    // present only over https (covered by the session unit tests).
    expect(cookie).not.toContain('Secure');
    const row = await env.DB.prepare('SELECT success FROM login_attempts').first<{
      success: number;
    }>();
    expect(row?.success).toBe(1);
  });

  it('rejects a wrong password with 401 and records a failure', async () => {
    const response = await call('/api/auth/login', {
      method: 'POST',
      json: { username: TEST_USERNAME, password: 'nope' },
    });
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await response.json()).toMatchObject({ error: API_ERROR.INVALID_CREDENTIALS });
    expect(response.headers.get('Set-Cookie')).toBeNull();
    const row = await env.DB.prepare('SELECT success FROM login_attempts').first<{
      success: number;
    }>();
    expect(row?.success).toBe(0);
  });

  it('rejects a wrong username with the same response as a wrong password', async () => {
    const response = await call('/api/auth/login', {
      method: 'POST',
      json: { username: 'someone-else', password: TEST_PASSWORD },
    });
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await response.json()).toMatchObject({ error: API_ERROR.INVALID_CREDENTIALS });
  });

  it('validates the body', async () => {
    const response = await call('/api/auth/login', { method: 'POST', json: { username: '' } });
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const body = await response.json<{ error: string; issues: { path: string }[] }>();
    expect(body.error).toBe(API_ERROR.VALIDATION);
    expect(body.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['username', 'password']),
    );
  });

  it('locks the account after too many failures and unlocks on the window', async () => {
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES_PER_ACCOUNT; attempt += 1) {
      const response = await call('/api/auth/login', {
        method: 'POST',
        json: { username: TEST_USERNAME, password: 'wrong' },
      });
      expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    }
    const blocked = await call('/api/auth/login', {
      method: 'POST',
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(blocked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(blocked.headers.get('Retry-After')).toMatch(/^\d+$/u);
    expect(await blocked.json()).toMatchObject({ error: API_ERROR.RATE_LIMITED });

    // The lock follows the account, not the source …
    const other = await call('/api/auth/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(other.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);

    // … and the lock lifts once the failures age out of the window.
    await env.DB.prepare(
      "UPDATE login_attempts SET attempted_at = '2000-01-01T00:00:00.000Z'",
    ).run();
    const unlocked = await call('/api/auth/login', {
      method: 'POST',
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(unlocked.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('gives attempts sent together no more guesses than attempts sent in turn', async () => {
    const together = LOGIN_MAX_FAILURES_PER_ACCOUNT * 3;
    const statuses = await Promise.all(
      Array.from({ length: together }, async (_, index) => {
        const response = await call('/api/auth/login', {
          method: 'POST',
          // From as many sources, so only the account's own limit can hold them.
          headers: { 'CF-Connecting-IP': `198.51.100.${String(index)}` },
          json: { username: TEST_USERNAME, password: 'wrong' },
        });
        return response.status;
      }),
    );
    const checked = statuses.filter((status) => status === HTTP_STATUS.UNAUTHORIZED);
    expect(checked).toHaveLength(LOGIN_MAX_FAILURES_PER_ACCOUNT);
    expect(statuses.filter((status) => status === HTTP_STATUS.TOO_MANY_REQUESTS)).toHaveLength(
      together - LOGIN_MAX_FAILURES_PER_ACCOUNT,
    );
    // The refused ones left nothing behind to keep the account locked for longer.
    const rows = await env.DB.prepare('SELECT count(*) AS n FROM login_attempts').first<{
      n: number;
    }>();
    expect(rows?.n).toBe(LOGIN_MAX_FAILURES_PER_ACCOUNT);
  });

  it('never counts a right password against the account, however often it signs in', async () => {
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES_PER_ACCOUNT * 2 + 1; attempt += 1) {
      const response = await call('/api/auth/login', {
        method: 'POST',
        json: { username: TEST_USERNAME, password: TEST_PASSWORD },
      });
      expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
    }
    const failures = await env.DB.prepare(
      'SELECT count(*) AS n FROM login_attempts WHERE success = 0',
    ).first<{ n: number }>();
    expect(failures?.n).toBe(0);
  });

  it('counts an IPv6 source by its /64, and keeps the whole address on the session', async () => {
    const guess = async (ip: string, attempt: number) => {
      const response = await call('/api/auth/login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': ip },
        // A name of its own each time, so only the source's limit can hold it.
        json: { username: `nobody-${ip}-${String(attempt)}`, password: 'wrong' },
      });
      return response.status;
    };
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES_PER_IP; attempt += 1) {
      expect(await guess(`2001:db8:1:2::${String(attempt + 1)}`, attempt)).toBe(
        HTTP_STATUS.UNAUTHORIZED,
      );
    }
    expect(await guess('2001:db8:1:2:ffff::9', 0)).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(await guess('2001:db8:1:3::1', 0)).toBe(HTTP_STATUS.UNAUTHORIZED);
    const ip = '2001:db8:1:4::77';
    const signedIn = await call('/api/auth/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': ip },
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(signedIn.status).toBe(HTTP_STATUS.NO_CONTENT);
    const session = await env.DB.prepare('SELECT count(*) AS n FROM sessions WHERE ip = ?1')
      .bind(ip)
      .first<{ n: number }>();
    expect(session?.n).toBe(1);
  });

  it('refuses a cross-site login attempt', async () => {
    const response = await call('/api/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(response.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await response.json()).toMatchObject({ error: API_ERROR.CSRF });
  });

  it('accepts a request that browsers mark as same-origin without an Origin header', async () => {
    const response = await call('/api/auth/login', {
      method: 'POST',
      headers: { Origin: '', 'Sec-Fetch-Site': 'same-origin' },
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
  });
});

describe('session enforcement', () => {
  it('answers 401 for any API path without a session, before 404', async () => {
    const response = await call('/api/does-not-exist');
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await response.json()).toMatchObject({ error: API_ERROR.UNAUTHENTICATED });
  });

  it('answers 404 for an unknown path with a session', async () => {
    const token = await login();
    const response = await call('/api/does-not-exist', { cookie: token });
    expect(response.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('rejects a forged cookie', async () => {
    const response = await call('/api/does-not-exist', { cookie: 'forged.token' });
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('reports the session status', async () => {
    const anonymous = await call('/api/auth/session');
    expect(await anonymous.json()).toEqual({
      authenticated: false,
      revealGranted: false,
      mail: false,
      credentials: true,
      passwordChangeRequired: false,
      mfaEnabled: false,
      displayName: '',
      avatarUpdatedAt: null,
      addressLookup: false,
      // Sign-up and the providers are off on a self-hosted install, as here.
      signup: false,
      providers: [],
      emailVerified: false,
      billing: false,
      tenants: false,
      // Nobody is asked to agree to terms here either.
      terms: null,
      organizations: [],
    });
    const token = await login();
    const signedIn = await call('/api/auth/session', { cookie: token });
    // The first sign-in seeded the owner account from the configured login.
    expect(await signedIn.json()).toMatchObject({
      authenticated: true,
      username: TEST_USERNAME,
      role: 'owner',
      clientScope: null,
      email: '',
      mail: false,
      passwordChangeRequired: false,
      organizations: [{ id: DEFAULT_ORGANIZATION_ID, name: 'Default organization' }],
    });
  });

  it('logs out by clearing the cookie', async () => {
    const token = await login();
    const response = await call('/api/auth/logout', { method: 'POST', cookie: token });
    expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });

  it('reports the actual client scope without treating a limited account as unscoped', async () => {
    const token = await login();
    const made = await call('/api/clients', {
      method: 'POST',
      cookie: token,
      json: { name: 'Scoped client' },
    });
    expect(made.status).toBe(HTTP_STATUS.CREATED);
    const { client } = await made.json<{ client: { id: string } }>();
    await env.DB.prepare(
      'UPDATE memberships SET client_scope = ?1 WHERE user_id = (SELECT id FROM users WHERE username = ?2)',
    )
      .bind(client.id, TEST_USERNAME)
      .run();
    const response = await call('/api/auth/session', { cookie: token });
    expect(await response.json()).toMatchObject({ authenticated: true, clientScope: client.id });
  });

  it('never leaks the password hash or secrets in the session response', async () => {
    const token = await login();
    const response = await call('/api/auth/session', { cookie: token });
    const text = await response.text();
    expect(text).not.toContain('pbkdf2');
    expect(text).not.toContain(env.SESSION_SECRET);
  });
});

describe('security headers', () => {
  it('are present on every API response, including errors', async () => {
    for (const response of [
      await call('/api/health'),
      await call('/api/does-not-exist'),
      await call('/api/auth/login', { method: 'POST', json: {} }),
    ]) {
      const present = Object.fromEntries(
        Object.keys(API_SECURITY_HEADERS).map((name) => [name, response.headers.get(name)]),
      );
      expect(present).toEqual(API_SECURITY_HEADERS);
    }
  });
});

describe('login helper', () => {
  it('fails loudly when no cookie is set', () => {
    expect(() => sessionTokenFrom(new Response(null))).toThrow('no session cookie');
  });
});
