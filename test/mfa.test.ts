// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  MFA_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../shared/constants.ts';
import { RECOVERY_CODE_COUNT } from '../worker/auth/totp-constants.ts';
import { totpCode } from '../worker/auth/totp.ts';
import { base32Decode } from '../worker/crypto/base32.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { getAccountByUsername } from '../worker/db/users.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { MfaSetup, MfaStatus, RecoveryCodes } from '../shared/schemas/mfa.ts';
import type { User } from '../shared/schemas/user.ts';

// The second factor against the real Worker: enrollment with a first code,
// recovery codes shown once, a sign-in that stops at a challenge until a
// code or a recovery code arrives, replay and guessing refused, and the
// ways out (the account turns it off, a manager resets it).

const PASSWORD = 'mfa-account-phrase-2026';
const RECOVERY_CODE = /^[a-z2-7]{4}-[a-z2-7]{4}$/u;

let owner: ApiClient;
let member: User;
let memberCookie = '';
let secret: Uint8Array;
let recoveryCodes: string[] = [];

function cookieValue(response: Response, name: string): string | undefined {
  const match = new RegExp(`${name}=([^;]*)`, 'u').exec(response.headers.get('Set-Cookie') ?? '');
  return match?.[1];
}

async function passwordStep(username: string, password: string): Promise<Response> {
  return await call('/api/auth/login', { method: 'POST', json: { username, password } });
}

async function codeStep(challenge: string, code: string): Promise<Response> {
  return await call('/api/auth/login/mfa', {
    method: 'POST',
    json: { code },
    headers: { Cookie: `${MFA_COOKIE_NAME}=${challenge}` },
  });
}

/** The code the app would show one step ahead, so it never collides with the last accepted step. */
async function nextCode(offset = 1): Promise<string> {
  return await totpCode(secret, nowSeconds(), offset);
}

/**
 * Only one step ahead of "now" is ever accepted, and each accepted step is
 * remembered, so a test that needs another code pretends a period passed
 * by forgetting the last accepted step.
 */
async function forgetLastStep(): Promise<void> {
  await env.DB.prepare('UPDATE user_mfa SET last_step = last_step - 1 WHERE user_id = ?1')
    .bind(member.id)
    .run();
}

/** Enroll the member from scratch: a fresh secret, confirmed with its first code. */
async function enrolAgain(): Promise<void> {
  const me = apiClient(memberCookie);
  const setup = await me<MfaSetup>('/api/users/me/mfa/setup', { method: 'POST' });
  secret = base32Decode(setup.secret);
  await me<RecoveryCodes>('/api/users/me/mfa/enable', {
    method: 'POST',
    json: { code: await nextCode(0) },
  });
}

async function status(cookie: string): Promise<MfaStatus> {
  return await apiClient(cookie)<MfaStatus>('/api/users/me/mfa');
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  owner = apiClient(await login());
  ({ user: member } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'mfa-user',
        email: '',
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  ));
  memberCookie = sessionTokenFrom(await passwordStep('mfa-user', PASSWORD));
});

describe('enrollment', () => {
  it('starts off, hands out a secret and an otpauth link, and turns on with a first code', async () => {
    expect(await status(memberCookie)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const me = apiClient(memberCookie);
    const setup = await me<MfaSetup>('/api/users/me/mfa/setup', { method: 'POST' });
    // The issuer is the deployment's own name (wrangler.jsonc APP_NAME).
    const issuer = encodeURIComponent(env.APP_NAME);
    expect(setup.uri).toBe(
      `otpauth://totp/${issuer}:mfa-user?secret=${setup.secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`,
    );
    secret = base32Decode(setup.secret);
    // Pending enrollment is not a second factor yet: a plain sign-in still works.
    const plain = await passwordStep('mfa-user', PASSWORD);
    expect(plain.status).toBe(HTTP_STATUS.NO_CONTENT);
    const wrong = await me<{ error: string }>(
      '/api/users/me/mfa/enable',
      { method: 'POST', json: { code: '000000' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(wrong.error).toBe(API_ERROR.INVALID_CODE);
    const enabled = await me<RecoveryCodes>('/api/users/me/mfa/enable', {
      method: 'POST',
      json: { code: await nextCode(0) },
    });
    recoveryCodes = enabled.recoveryCodes;
    expect(recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
    for (const code of recoveryCodes) {
      expect(code).toMatch(RECOVERY_CODE);
    }
    expect(await status(memberCookie)).toEqual({
      enabled: true,
      recoveryCodesLeft: RECOVERY_CODE_COUNT,
    });
    const session = await me<{ mfaEnabled: boolean }>('/api/auth/session');
    expect(session.mfaEnabled).toBe(true);
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.find((user) => user.id === member.id)?.mfaEnabled).toBe(true);
    // Nothing secret is stored in the clear.
    const row = await env.DB.prepare('SELECT secret_sealed FROM user_mfa WHERE user_id = ?1')
      .bind(member.id)
      .first<{ secret_sealed: string }>();
    expect(row?.secret_sealed).toMatch(/^v1\./u);
    expect(row?.secret_sealed).not.toContain(setup.secret);
    const codes = await env.DB.prepare(
      'SELECT code_sealed FROM mfa_recovery_codes WHERE user_id = ?1',
    )
      .bind(member.id)
      .all<{ code_sealed: string }>();
    expect(codes.results).toHaveLength(RECOVERY_CODE_COUNT);
    for (const stored of codes.results) {
      expect(recoveryCodes).not.toContain(stored.code_sealed);
    }
    await me('/api/users/me/mfa/setup', { method: 'POST' }, HTTP_STATUS.CONFLICT);
  });
});

describe('signing in with a second factor', () => {
  it('stops at a challenge after the password and opens the session on a code', async () => {
    const first = await passwordStep('mfa-user', PASSWORD);
    expect(first.status).toBe(HTTP_STATUS.OK);
    expect(await first.json()).toEqual({ mfaRequired: true });
    expect(cookieValue(first, SESSION_COOKIE_NAME)).toBeUndefined();
    const challenge = cookieValue(first, MFA_COOKIE_NAME) ?? '';
    expect(challenge).not.toBe('');

    const wrong = await codeStep(challenge, '123456');
    expect(wrong.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await wrong.json()).toMatchObject({ error: API_ERROR.INVALID_CODE });

    const opened = await codeStep(challenge, await nextCode(1));
    expect(opened.status).toBe(HTTP_STATUS.NO_CONTENT);
    const session = cookieValue(opened, SESSION_COOKIE_NAME) ?? '';
    expect(session).not.toBe('');
    expect(opened.headers.get('Set-Cookie')).toContain(`${MFA_COOKIE_NAME}=;`);
    const inside = await call('/api/clients', { cookie: session });
    expect(inside.status).toBe(HTTP_STATUS.OK);
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
    expect(events.map((event) => event.action).slice(0, 3)).toEqual([
      'login_succeeded',
      'mfa_failed',
      'mfa_challenged',
    ]);
  });

  it('refuses a replayed code, a stale challenge, and a session cookie in its place', async () => {
    // The step accepted a moment ago cannot be used again within its window.
    const first = await passwordStep('mfa-user', PASSWORD);
    const challenge = cookieValue(first, MFA_COOKIE_NAME) ?? '';
    const replayed = await codeStep(challenge, await nextCode(1));
    expect(replayed.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const none = await call('/api/auth/login/mfa', { method: 'POST', json: { code: '123456' } });
    expect(none.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await none.json()).toMatchObject({ error: API_ERROR.CHALLENGE_EXPIRED });
    const asSession = await codeStep(memberCookie, await nextCode(2));
    expect(asSession.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await asSession.json()).toMatchObject({ error: API_ERROR.CHALLENGE_EXPIRED });
  });

  it('accepts a recovery code once, in any spelling, and counts it as spent', async () => {
    const [code = ''] = recoveryCodes;
    const first = await passwordStep('mfa-user', PASSWORD);
    const challenge = cookieValue(first, MFA_COOKIE_NAME) ?? '';
    const opened = await codeStep(challenge, ` ${code.toUpperCase().replace('-', ' ')} `);
    expect(opened.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await status(memberCookie)).toEqual({
      enabled: true,
      recoveryCodesLeft: RECOVERY_CODE_COUNT - 1,
    });
    const again = await passwordStep('mfa-user', PASSWORD);
    const spent = await codeStep(cookieValue(again, MFA_COOKIE_NAME) ?? '', code);
    expect(spent.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
    expect(events.some((event) => event.action === 'recovery_code_used')).toBe(true);
  });

  it('spends one code, or one recovery code, on one of two sign-ins that present it at once', async () => {
    const [, unused = ''] = recoveryCodes;
    await env.DB.prepare('UPDATE user_mfa SET last_step = 0 WHERE user_id = ?1')
      .bind(member.id)
      .run();
    for (const code of [await nextCode(1), unused]) {
      // The two attempts are the only ones counted: the lock is not what is under test here.
      await env.DB.prepare('DELETE FROM login_attempts').run();
      const challenges = [];
      for (let index = 0; index < 2; index += 1) {
        const step = await passwordStep('mfa-user', PASSWORD);
        challenges.push(cookieValue(step, MFA_COOKIE_NAME) ?? '');
      }
      const answers = await Promise.all(
        challenges.map(async (challenge) => await codeStep(challenge, code)),
      );
      expect(answers.map((answer) => answer.status).toSorted((a, b) => a - b)).toEqual([
        HTTP_STATUS.NO_CONTENT,
        HTTP_STATUS.UNAUTHORIZED,
      ]);
    }
  });

  it('counts wrong codes and passwords given inside a session, and locks as a sign-in does', async () => {
    const me = apiClient(memberCookie);
    const again = [
      { path: '/api/users/me/mfa/recovery-codes', json: { code: '000000' } },
      { path: '/api/users/me/mfa/disable', json: { password: 'not-it', code: '000000' } },
      { path: '/api/users/me/mfa/disable', json: { password: PASSWORD, code: '000000' } },
      {
        path: '/api/users/me/password',
        json: { currentPassword: 'not-it', newPassword: 'mfa-account-phrase-2027' },
      },
    ];
    for (const { path, json } of again) {
      await env.DB.prepare('DELETE FROM login_attempts').run();
      for (let index = 0; index < LOGIN_MAX_FAILURES_PER_ACCOUNT; index += 1) {
        await me(path, { method: 'POST', json }, HTTP_STATUS.BAD_REQUEST);
      }
      const locked = await me<{ error: string }>(
        path,
        { method: 'POST', json },
        HTTP_STATUS.TOO_MANY_REQUESTS,
      );
      expect(locked.error).toBe(API_ERROR.RATE_LIMITED);
    }
    await env.DB.prepare('DELETE FROM login_attempts').run();
    expect(await status(memberCookie)).toMatchObject({ enabled: true });
  });

  it('locks the account after too many wrong codes, like wrong passwords', async () => {
    await env.DB.prepare('DELETE FROM login_attempts').run();
    const first = await passwordStep('mfa-user', PASSWORD);
    const challenge = cookieValue(first, MFA_COOKIE_NAME) ?? '';
    for (let index = 0; index < LOGIN_MAX_FAILURES_PER_ACCOUNT; index += 1) {
      const wrong = await codeStep(challenge, '000000');
      expect(wrong.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    }
    const locked = await codeStep(challenge, await nextCode(1));
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const password = await passwordStep('mfa-user', PASSWORD);
    expect(password.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    await env.DB.prepare('DELETE FROM login_attempts').run();
  });
});

describe('ways out', () => {
  it('re-issues recovery codes for a code, and turns off for the password and a code', async () => {
    const me = apiClient(memberCookie);
    await forgetLastStep();
    const fresh = await me<RecoveryCodes>('/api/users/me/mfa/recovery-codes', {
      method: 'POST',
      json: { code: await nextCode(1) },
    });
    expect(fresh.recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(fresh.recoveryCodes).not.toEqual(recoveryCodes);
    expect(await status(memberCookie)).toEqual({
      enabled: true,
      recoveryCodesLeft: RECOVERY_CODE_COUNT,
    });
    await forgetLastStep();
    await me(
      '/api/users/me/mfa/disable',
      { method: 'POST', json: { password: 'not-the-phrase', code: await nextCode(1) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await me(
      '/api/users/me/mfa/disable',
      { method: 'POST', json: { password: PASSWORD, code: '000000' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await me(
      '/api/users/me/mfa/disable',
      { method: 'POST', json: { password: PASSWORD, code: fresh.recoveryCodes[0] ?? '' } },
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await status(memberCookie)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const plain = await passwordStep('mfa-user', PASSWORD);
    expect(plain.status).toBe(HTTP_STATUS.NO_CONTENT);
    await me(
      '/api/users/me/mfa/disable',
      {
        method: 'POST',
        json: { password: PASSWORD, code: '000000' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('lets a manager remove someone’s second factor, but not the owner’s', async () => {
    await enrolAgain();
    const challenged = await passwordStep('mfa-user', PASSWORD);
    expect(challenged.status).toBe(HTTP_STATUS.OK);
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    const refused = await call(`/api/users/${ownerRecord?.id ?? ''}/mfa`, {
      method: 'DELETE',
      cookie: memberCookie,
    });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    await owner(`/api/users/${member.id}/mfa`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(`/api/users/${member.id}/mfa`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const plain = await passwordStep('mfa-user', PASSWORD);
    expect(plain.status).toBe(HTTP_STATUS.NO_CONTENT);
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
    expect(events.find((event) => event.action === 'mfa_reset')).toMatchObject({
      targetId: member.id,
      targetUsername: 'mfa-user',
    });
  });

  it('re-seals second-factor secrets and recovery codes on key rotation', async () => {
    await enrolAgain();
    const before = await env.DB.prepare('SELECT secret_sealed FROM user_mfa WHERE user_id = ?1')
      .bind(member.id)
      .first<{ secret_sealed: string }>();
    const rotated = await owner<{ resealed: number }>('/api/credentials/rotate', {
      method: 'POST',
    });
    expect(rotated.resealed).toBeGreaterThanOrEqual(RECOVERY_CODE_COUNT + 1);
    const after = await env.DB.prepare('SELECT secret_sealed FROM user_mfa WHERE user_id = ?1')
      .bind(member.id)
      .first<{ secret_sealed: string }>();
    expect(after?.secret_sealed).not.toBe(before?.secret_sealed);
    const first = await passwordStep('mfa-user', PASSWORD);
    const opened = await codeStep(cookieValue(first, MFA_COOKIE_NAME) ?? '', await nextCode(1));
    expect(opened.status).toBe(HTTP_STATUS.NO_CONTENT);
  });
});
