// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AUDIT_PAGE_SIZE, HTTP_STATUS, DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { recordAuditEvent } from '../worker/db/audit.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { createResetToken } from '../worker/db/users.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import { createSite } from './site.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';
import type { User } from '../shared/schemas/user.ts';

// The security audit log against the real Worker: every auth and account
// event leaves a row with who, whom, and where from; managers read it
// newest first; a user cannot.

const USER_PASSWORD = 'audit-phrase-one-1';
const AGENT = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0';
const IP = '198.51.100.9';
/** How the CSV export ends each line. */
const CSV_LINE_BREAK = '\r\n';

let owner: ApiClient;
let ownerId = '';
let member: User;

function silence(): void {
  // Keeps the security log lines under test out of the test output.
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function events(): Promise<AuditEvent[]> {
  const { events: page } = await owner<AuditList>('/api/audit');
  return page;
}

async function signIn(username: string, password: string): Promise<Response> {
  return await call('/api/auth/login', {
    method: 'POST',
    json: { username, password },
    headers: { 'User-Agent': AGENT, 'CF-Connecting-IP': IP },
  });
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  await env.DB.prepare('DELETE FROM audit_events').run();
  const cookie = await login();
  owner = apiClient(cookie);
  const session = await owner<{ userId: string }>('/api/auth/session');
  ownerId = session.userId;
  ({ user: member } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'audit-user',
        email: '',
        role: 'user',
        password: USER_PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  ));
});

describe('the audit log', () => {
  it('records sign-ins, failed attempts with what was typed, and sign-outs, with origin', async () => {
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation(silence);
    const failed = await signIn('nobody-here', 'wrong-password-123');
    expect(failed.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const wrong = await signIn('audit-user', 'wrong-password-123');
    expect(wrong.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const ok = await signIn('audit-user', USER_PASSWORD);
    expect(ok.status).toBe(HTTP_STATUS.NO_CONTENT);
    const cookie = sessionTokenFrom(ok);
    await call('/api/auth/logout', { method: 'POST', cookie });

    const page = await events();
    const [out, signedIn, wrongPassword, unknown] = page;
    expect(out).toMatchObject({
      action: 'logged_out',
      actorId: member.id,
      actorUsername: 'audit-user',
    });
    expect(signedIn).toMatchObject({
      action: 'login_succeeded',
      actorId: member.id,
      actorUsername: 'audit-user',
      ip: IP,
      userAgent: AGENT,
      targetId: null,
      targetUsername: '',
    });
    expect(wrongPassword).toMatchObject({
      action: 'login_failed',
      actorId: member.id,
      actorUsername: 'audit-user',
      ip: IP,
    });
    expect(unknown).toMatchObject({
      action: 'login_failed',
      actorId: null,
      actorUsername: 'nobody-here',
    });
    const text = JSON.stringify(page);
    expect(text).not.toContain('wrong-password-123');
    expect(text).not.toContain(USER_PASSWORD);
    // Each entry is also a structured security log line.
    const lines = consoleInfo.mock.calls.map((args) => JSON.parse(args[0] as string) as unknown);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 'info',
        event: 'security',
        message: 'login_failed',
        detail: 'nobody-here',
      }),
    );
  });

  it('records the account lifecycle with the target and a note', async () => {
    const { user: created } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'audit-temp',
          email: '',
          role: 'admin',
          password: USER_PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/users/${created.id}`, {
      method: 'PATCH',
      json: { role: 'user', email: 'temp@example.com' },
    });
    await owner(
      `/api/users/${created.id}/password`,
      { method: 'POST', json: { password: USER_PASSWORD } },
      HTTP_STATUS.NO_CONTENT,
    );
    await owner(`/api/users/${created.id}/sessions`, { method: 'DELETE' });
    await owner(`/api/users/${created.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const page = await events();
    const mine = page.filter((event) => event.targetId === created.id);
    expect(mine.map((event) => [event.action, event.detail])).toEqual([
      ['user_deleted', ''],
      ['sessions_revoked', 'ended 0 sessions'],
      ['password_set', 'ended 0 sessions'],
      ['user_updated', 'email, role'],
      ['user_created', 'as admin'],
    ]);
    for (const event of mine) {
      expect(event).toMatchObject({
        actorId: ownerId,
        actorUsername: TEST_USERNAME,
        targetUsername: 'audit-temp',
      });
    }
  });

  it('records one’s own password change, session revocations, resets, and an export', async () => {
    const first = sessionTokenFrom(await signIn('audit-user', USER_PASSWORD));
    const second = sessionTokenFrom(await signIn('audit-user', USER_PASSWORD));
    const asMember = apiClient(first);
    const { sessions } = await asMember<{ sessions: { id: string; current: boolean }[] }>(
      '/api/users/me/sessions',
    );
    const other = sessions.find((entry) => !entry.current);
    await asMember(
      `/api/users/me/sessions/${other?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    const withSecond = await call('/api/clients', { cookie: second });
    expect(withSecond.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const changed = await call('/api/users/me/password', {
      method: 'POST',
      cookie: first,
      json: { currentPassword: USER_PASSWORD, newPassword: 'audit-phrase-two-2' },
    });
    expect(changed.status).toBe(HTTP_STATUS.NO_CONTENT);
    const fresh = apiClient(sessionTokenFrom(changed));
    await fresh('/api/users/me', {
      method: 'PATCH',
      json: { email: 'audit@example.com', currentPassword: 'audit-phrase-two-2' },
    });
    await fresh('/api/users/me/sessions', { method: 'DELETE' });
    const token = await createResetToken(
      env.DB,
      { id: member.id, email: 'audit@example.com' },
      nowSeconds(),
    );
    const reset = await call('/api/auth/reset', {
      method: 'POST',
      json: { token, password: USER_PASSWORD },
    });
    expect(reset.status).toBe(HTTP_STATUS.NO_CONTENT);
    await owner('/api/export');

    const page = await events();
    expect(page[0]).toMatchObject({ action: 'export_downloaded', actorId: ownerId });
    expect(page[1]).toMatchObject({
      action: 'password_reset',
      actorId: member.id,
      actorUsername: 'audit-user',
    });
    const byMember = page.filter((event) => event.actorId === member.id);
    expect(byMember.map((event) => event.action).slice(0, 5)).toEqual([
      'password_reset',
      'sessions_revoked',
      'user_updated',
      'password_changed',
      'session_revoked',
    ]);
    expect(JSON.stringify(page)).not.toContain(token);
  });

  it('records a credential key rotation', async () => {
    const site = await createSite(owner);
    await owner(`/api/items/${site.item}/credentials`, {
      method: 'PUT',
      json: {
        username: 'admin',
        password: 'device-pw-1',
        sshUsername: '',
        sshPort: '',
        sshPassword: '',
        sshKey: '',
        notes: '',
      },
    });
    await owner('/api/credentials/rotate', { method: 'POST' });
    const [rotated] = await events();
    expect(rotated).toMatchObject({
      action: 'credential_key_rotated',
      actorId: ownerId,
      detail: expect.stringMatching(/^re-sealed \d+$/u) as string,
    });
    expect(JSON.stringify(await events())).not.toContain('device-pw-1');
  });

  it('is read by managers only, newest first, one page at a time', async () => {
    const memberCookie = sessionTokenFrom(await signIn('audit-user', USER_PASSWORD));
    const refused = await call('/api/audit', { cookie: memberCookie });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    const anonymous = await call('/api/audit');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);

    for (let index = 0; index < AUDIT_PAGE_SIZE + 2; index += 1) {
      await recordAuditEvent(env.DB, {
        organizationId: DEFAULT_ORGANIZATION_ID,
        action: 'login_failed',
        actorId: null,
        actorUsername: `filler-${String(index)}`,
        ip: IP,
        userAgent: AGENT,
      });
    }
    const first = await owner<AuditList>('/api/audit');
    expect(first.events).toHaveLength(AUDIT_PAGE_SIZE);
    expect(first.truncated).toBe(true);
    const times = first.events.map((event) => event.at);
    expect(times).toEqual(times.toSorted((a, b) => b.localeCompare(a)));
    const oldest = first.events.at(-1)?.at ?? '';
    const second = await owner<AuditList>(`/api/audit?before=${encodeURIComponent(oldest)}`);
    expect(second.events.length).toBeGreaterThan(0);
    for (const event of second.events) {
      expect(event.at < oldest).toBe(true);
    }
    const seen = new Set(first.events.map((event) => event.id));
    expect(second.events.some((event) => seen.has(event.id))).toBe(false);
  });

  it('records a lockout', async () => {
    for (let index = 0; index < 5; index += 1) {
      await signIn('audit-user', 'wrong-password-123');
    }
    const locked = await signIn('audit-user', USER_PASSWORD);
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const [lockout] = await events();
    expect(lockout).toMatchObject({
      action: 'login_locked',
      actorId: null,
      actorUsername: 'audit-user',
      ip: IP,
    });
    await env.DB.prepare('DELETE FROM login_attempts').run();
    const unlocked = await signIn(TEST_USERNAME, TEST_PASSWORD);
    expect(unlocked.status).toBe(HTTP_STATUS.NO_CONTENT);
  });
});

describe('who did it and to whom', () => {
  it('names the actor and the target by display name as they are now, in the log and its CSV', async () => {
    const { user: target } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'audit-named',
          email: '',
          role: 'user',
          password: USER_PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await owner('/api/users/me', { method: 'PATCH', json: { displayName: 'Olive Owner' } });
    const name = async (displayName: string): Promise<void> => {
      await env.DB.prepare('UPDATE users SET display_name = ?2 WHERE id = ?1')
        .bind(target.id, displayName)
        .run();
    };
    const theirs = async (): Promise<AuditEvent | undefined> => {
      const page = await events();
      return page.find((event) => event.targetId === target.id && event.action === 'user_updated');
    };
    try {
      await name('Nadia Named');
      await owner(`/api/users/${target.id}`, { method: 'PATCH', json: { email: 'n@example.com' } });
      expect(await theirs()).toMatchObject({
        actorUsername: TEST_USERNAME,
        actorDisplayName: 'Olive Owner',
        targetUsername: 'audit-named',
        targetDisplayName: 'Nadia Named',
      });
      // The CSV names each person as the page does, then by username and id.
      const csv = await call('/api/audit/export.csv?action=user_updated', {
        cookie: await login(),
      });
      const text = await csv.text();
      const row = text.split(CSV_LINE_BREAK).find((line) => line.includes('audit-named'));
      expect(row?.split(',').slice(2, 9)).toEqual([
        'Olive Owner',
        TEST_USERNAME,
        ownerId,
        'changed the account',
        'Nadia Named',
        'audit-named',
        target.id,
      ]);
      // A rename reads on the rows already written; a removed account by its username alone.
      await name('Nadia R. Named');
      expect(await theirs()).toMatchObject({ targetDisplayName: 'Nadia R. Named' });
      await owner(`/api/users/${target.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
      expect(await theirs()).toMatchObject({
        targetUsername: 'audit-named',
        targetDisplayName: '',
      });
      // Nobody signed in has no display name to read.
      const page = await events();
      const anonymous = page.filter((event) => event.actorId === null);
      expect(anonymous.length).toBeGreaterThan(0);
      expect(anonymous.every((event) => event.actorDisplayName === '')).toBe(true);
    } finally {
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    }
  });
});
