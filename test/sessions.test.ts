// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  SESSION_IDLE_TIMEOUT_SECONDS,
  SESSION_MAX_AGE_SECONDS,
  SESSION_TOUCH_INTERVAL_SECONDS,
} from '../shared/constants.ts';
import { getAccountByUsername } from '../worker/db/users.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import type { SessionEntry } from '../shared/schemas/user.ts';

// Server-side sessions (migration 0019) against the real Worker: a session
// is a row, sign-out ends it for every copy of the cookie, the account sees
// and ends its own sessions, idle and absolute limits close them, and a
// manager can sign someone out everywhere.

const PHONE_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1';
const LAPTOP_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0';
const USER_PASSWORD = 'session-phrase-1';
const MINUTE_SECONDS = 60;

let owner: ApiClient;
let memberId = '';

async function signIn(
  username: string,
  password: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await call('/api/auth/login', {
    method: 'POST',
    json: { username, password },
    headers,
  });
  expect(response.status).toBe(HTTP_STATUS.NO_CONTENT);
  return sessionTokenFrom(response);
}

async function status(cookie: string): Promise<number> {
  const response = await call('/api/clients', { cookie });
  return response.status;
}

/** The id of the session behind a cookie. */
async function currentSessionId(cookie: string): Promise<string> {
  const sessions = await sessionsOf(cookie);
  return sessions.find((entry) => entry.current)?.id ?? '';
}

async function sessionsOf(cookie: string): Promise<SessionEntry[]> {
  const { sessions } = await apiClient(cookie)<{ sessions: SessionEntry[] }>(
    '/api/users/me/sessions',
  );
  return sessions;
}

/** Move a session row's clock, as if time had passed. */
async function ageSession(id: string, column: 'last_seen_at' | 'expires_at', secondsAgo: number) {
  const at = new Date(Date.now() - secondsAgo * MILLISECONDS_PER_SECOND).toISOString();
  await env.DB.prepare(`UPDATE sessions SET ${column} = ?1 WHERE id = ?2`).bind(at, id).run();
}

async function lastSeenOf(id: string): Promise<string> {
  const row = await env.DB.prepare('SELECT last_seen_at FROM sessions WHERE id = ?1')
    .bind(id)
    .first<{ last_seen_at: string }>();
  return row?.last_seen_at ?? '';
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  owner = apiClient(await login());
  const { user } = await owner<{ user: { id: string } }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'sessions-user',
        email: '',
        role: 'user',
        password: USER_PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  memberId = user.id;
});

describe('sessions', () => {
  it('ends the session on the server at sign-out, so an old copy of the cookie is dead', async () => {
    const cookie = await login();
    expect(await status(cookie)).toBe(HTTP_STATUS.OK);
    const out = await call('/api/auth/logout', { method: 'POST', cookie });
    expect(out.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(out.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(await status(cookie)).toBe(HTTP_STATUS.UNAUTHORIZED);
    // Signing out again, or without any session, is still a quiet 204.
    const again = await call('/api/auth/logout', { method: 'POST', cookie });
    expect(again.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('lists the account’s sessions with device, address, and which one is this', async () => {
    const phone = await signIn(TEST_USERNAME, TEST_PASSWORD, {
      'User-Agent': PHONE_AGENT,
      'CF-Connecting-IP': '203.0.113.7',
    });
    const laptop = await signIn(TEST_USERNAME, TEST_PASSWORD, {
      'User-Agent': LAPTOP_AGENT,
    });
    const fromLaptop = await sessionsOf(laptop);
    const mine = fromLaptop.filter(
      (entry) => entry.userAgent === PHONE_AGENT || entry.userAgent === LAPTOP_AGENT,
    );
    expect(mine).toHaveLength(2);
    const phoneEntry = mine.find((entry) => entry.userAgent === PHONE_AGENT);
    expect(phoneEntry).toMatchObject({ ip: '203.0.113.7', current: false });
    expect(mine.find((entry) => entry.userAgent === LAPTOP_AGENT)).toMatchObject({
      ip: 'unknown',
      current: true,
    });
    for (const entry of mine) {
      expect(Date.parse(entry.expiresAt) - Date.parse(entry.createdAt)).toBe(
        SESSION_MAX_AGE_SECONDS * MILLISECONDS_PER_SECOND,
      );
    }
    // The phone sees itself as current instead.
    const fromPhone = await sessionsOf(phone);
    expect(fromPhone.find((entry) => entry.userAgent === PHONE_AGENT)?.current).toBe(true);
  });

  it('ends one other session, refuses to end this one that way, and 404s a stranger’s', async () => {
    const keep = await signIn('sessions-user', USER_PASSWORD);
    const lose = await signIn('sessions-user', USER_PASSWORD);
    const entries = await sessionsOf(keep);
    const current = entries.find((entry) => entry.current);
    const other = entries.find((entry) => !entry.current);
    expect(current).toBeDefined();
    expect(other).toBeDefined();
    const self = await call(`/api/users/me/sessions/${current?.id ?? ''}`, {
      method: 'DELETE',
      cookie: keep,
    });
    expect(self.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const ownerSessions = await owner<{ sessions: SessionEntry[] }>('/api/users/me/sessions');
    const strangers = await call(`/api/users/me/sessions/${ownerSessions.sessions[0]?.id ?? ''}`, {
      method: 'DELETE',
      cookie: keep,
    });
    expect(strangers.status).toBe(HTTP_STATUS.NOT_FOUND);
    const ended = await call(`/api/users/me/sessions/${other?.id ?? ''}`, {
      method: 'DELETE',
      cookie: keep,
    });
    expect(ended.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await status(lose)).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await status(keep)).toBe(HTTP_STATUS.OK);
  });

  it('signs out everywhere else in one call and says how many it ended', async () => {
    const keep = await signIn('sessions-user', USER_PASSWORD);
    const a = await signIn('sessions-user', USER_PASSWORD);
    const b = await signIn('sessions-user', USER_PASSWORD);
    const { revoked } = await apiClient(keep)<{ revoked: number }>('/api/users/me/sessions', {
      method: 'DELETE',
    });
    expect(revoked).toBeGreaterThanOrEqual(2);
    expect(await status(a)).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await status(b)).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await status(keep)).toBe(HTTP_STATUS.OK);
    expect(await sessionsOf(keep)).toHaveLength(1);
  });

  it('closes a session left idle and one past its absolute lifetime, but not an active one', async () => {
    const idle = await signIn('sessions-user', USER_PASSWORD);
    const idleId = await currentSessionId(idle);
    await ageSession(idleId, 'last_seen_at', SESSION_IDLE_TIMEOUT_SECONDS - MINUTE_SECONDS);
    expect(await status(idle)).toBe(HTTP_STATUS.OK);
    await ageSession(idleId, 'last_seen_at', SESSION_IDLE_TIMEOUT_SECONDS + MINUTE_SECONDS);
    expect(await status(idle)).toBe(HTTP_STATUS.UNAUTHORIZED);

    const old = await signIn('sessions-user', USER_PASSWORD);
    const oldId = await currentSessionId(old);
    await ageSession(oldId, 'expires_at', MINUTE_SECONDS);
    expect(await status(old)).toBe(HTTP_STATUS.UNAUTHORIZED);
    // An expired row is pruned by the next sign-in.
    await signIn('sessions-user', USER_PASSWORD);
    const gone = await env.DB.prepare('SELECT id FROM sessions WHERE id = ?1').bind(oldId).first();
    expect(gone).toBeNull();
  });

  it('writes the last-seen time back only after the touch interval', async () => {
    const cookie = await signIn('sessions-user', USER_PASSWORD);
    const id = await currentSessionId(cookie);
    await ageSession(id, 'last_seen_at', SESSION_TOUCH_INTERVAL_SECONDS - MINUTE_SECONDS);
    const recent = await lastSeenOf(id);
    expect(await status(cookie)).toBe(HTTP_STATUS.OK);
    expect(await lastSeenOf(id)).toBe(recent);
    await ageSession(id, 'last_seen_at', SESSION_TOUCH_INTERVAL_SECONDS + MINUTE_SECONDS);
    const stale = await lastSeenOf(id);
    expect(await status(cookie)).toBe(HTTP_STATUS.OK);
    expect(Date.parse(await lastSeenOf(id))).toBeGreaterThan(Date.parse(stale));
  });

  it('lets a manager sign someone out everywhere, but not the owner', async () => {
    const memberCookie = await signIn('sessions-user', USER_PASSWORD);
    expect(await status(memberCookie)).toBe(HTTP_STATUS.OK);
    const { revoked } = await owner<{ revoked: number }>(`/api/users/${memberId}/sessions`, {
      method: 'DELETE',
    });
    expect(revoked).toBeGreaterThanOrEqual(1);
    expect(await status(memberCookie)).toBe(HTTP_STATUS.UNAUTHORIZED);
    // A user cannot do this to anyone, and nobody does it to the owner.
    const asMember = await signIn('sessions-user', USER_PASSWORD);
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    const refused = await call(`/api/users/${ownerRecord?.id ?? ''}/sessions`, {
      method: 'DELETE',
      cookie: asMember,
    });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    const adminCookie = await login();
    const { user: admin } = await owner<{ user: { id: string } }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'sessions-admin',
          email: '',
          role: 'admin',
          password: USER_PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(admin.id).not.toBe('');
    const asAdmin = await signIn('sessions-admin', USER_PASSWORD);
    const ownerProtected = await call(`/api/users/${ownerRecord?.id ?? ''}/sessions`, {
      method: 'DELETE',
      cookie: asAdmin,
    });
    expect(ownerProtected.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await status(adminCookie)).toBe(HTTP_STATUS.OK);
  });

  it('ends every session of an account whose password a manager set', async () => {
    const before = await signIn('sessions-user', USER_PASSWORD);
    await owner(
      `/api/users/${memberId}/password`,
      { method: 'POST', json: { password: USER_PASSWORD } },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await status(before)).toBe(HTTP_STATUS.UNAUTHORIZED);
    const rows = await env.DB.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?1')
      .bind(memberId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });
});
