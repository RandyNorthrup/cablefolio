// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  API_TOKEN_TOUCH_INTERVAL_SECONDS,
  API_TOKENS_PER_ACCOUNT,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  TOKEN_MAX_FAILURES_PER_IP,
} from '../shared/constants.ts';
import { sha256Hex } from '../worker/crypto/hex.ts';
import { recordAttempt } from '../worker/db/login-attempts.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { getAccountByUsername } from '../worker/db/users.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  login,
  signInAs,
  tokenClient,
} from './helpers.ts';
import type { ApiToken, ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { User } from '../shared/schemas/user.ts';

// Personal API tokens against the real Worker: minted once and stored as a
// hash, presented as a bearer instead of the cookie, scoped, expiring,
// revocable, refused on the routes that never take one, rate limited per
// source when refused, and managed for others by managers.

const PASSWORD = 'token-account-phrase-2026';
const MINUTE_SECONDS = 60;
const DAY_SECONDS = 24 * 60 * 60;
const EVIL_ORIGIN = 'https://evil.example';

let owner: ApiClient;
let member: User;
let memberCookie = '';

interface TokenList {
  tokens: ApiToken[];
}

async function mint(
  cookie: string,
  input: { name: string; scope: 'read' | 'write'; expiresInDays?: number | null },
): Promise<ApiTokenCreated> {
  return await apiClient(cookie)<ApiTokenCreated>(
    '/api/users/me/tokens',
    { method: 'POST', json: input },
    HTTP_STATUS.CREATED,
  );
}

async function auditEvents(): Promise<AuditEvent[]> {
  const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
  return events;
}

async function findAudit(matches: (event: AuditEvent) => boolean): Promise<AuditEvent | undefined> {
  const events = await auditEvents();
  return events.find((event) => matches(event));
}

/** What a read of the client list answers when signed in as `credentials`. */
async function statusWith(credentials: { cookie?: string; bearer?: string }): Promise<number> {
  const response = await call('/api/clients', credentials);
  return response.status;
}

async function lastUsedOf(id: string): Promise<string | null> {
  const row = await tokenRow(id);
  return row.last_used_at;
}

async function tokenRow(id: string): Promise<{ token_hash: string; last_used_at: string | null }> {
  const row = await env.DB.prepare('SELECT token_hash, last_used_at FROM api_tokens WHERE id = ?1')
    .bind(id)
    .first<{ token_hash: string; last_used_at: string | null }>();
  if (row === null) {
    throw new Error(`no token row ${id}`);
  }
  return row;
}

/** Move a token's clock, as if time had passed. */
async function ageToken(
  id: string,
  column: 'last_used_at' | 'expires_at',
  secondsAgo: number,
): Promise<void> {
  const at = new Date(Date.now() - secondsAgo * MILLISECONDS_PER_SECOND).toISOString();
  await env.DB.prepare(`UPDATE api_tokens SET ${column} = ?1 WHERE id = ?2`).bind(at, id).run();
}

/** Revoke every live token of the account, so the per-account cap stays out of the way. */
async function revokeAll(cookie: string): Promise<void> {
  const me = apiClient(cookie);
  const { tokens } = await me<TokenList>('/api/users/me/tokens');
  for (const token of tokens.filter((entry) => entry.revokedAt === null)) {
    await me(`/api/users/me/tokens/${token.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  }
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  owner = apiClient(await login());
  member = await addAccount(owner, 'token-user', PASSWORD);
  memberCookie = await signInAs('token-user', PASSWORD);
});

describe('minting', () => {
  it('shows the secret once, lists the token without it, and stores only its hash', async () => {
    const before = Date.now();
    const { token, secret } = await mint(memberCookie, {
      name: 'CI',
      scope: 'read',
      expiresInDays: 30,
    });
    expect(secret).toMatch(/^pm_[\w-]{43}$/u);
    expect(token).toMatchObject({
      name: 'CI',
      prefix: secret.slice(0, 8),
      scope: 'read',
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(Date.parse(token.expiresAt ?? '') - before).toBeGreaterThanOrEqual(
      30 * DAY_SECONDS * MILLISECONDS_PER_SECOND - MINUTE_SECONDS * MILLISECONDS_PER_SECOND,
    );
    const { tokens } = await apiClient(memberCookie)<TokenList>('/api/users/me/tokens');
    expect(tokens.find((entry) => entry.id === token.id)).toEqual(token);
    expect(JSON.stringify(tokens)).not.toContain(secret);
    const row = await tokenRow(token.id);
    expect(row.token_hash).toBe(await sha256Hex(secret));
    expect(row.token_hash).not.toContain(secret.slice(3));
    const created = await findAudit((event) => event.action === 'token_created');
    expect(created).toMatchObject({ actorUsername: 'token-user' });
    expect(created?.detail).toContain(`CI (${token.prefix}…, read only), expires`);
    // Written as every Worker line writes a moment, never as the raw timestamp.
    expect(created?.detail).toMatch(/, expires \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/u);
    expect(created?.detail).not.toContain(secret);
  });

  it('refuses a blank name, an unknown scope, and an expiry outside a day to a year', async () => {
    const me = apiClient(memberCookie);
    for (const json of [
      { name: '  ', scope: 'read' },
      { name: 'x', scope: 'admin' },
      { name: 'x', scope: 'read', expiresInDays: 0 },
      { name: 'x', scope: 'read', expiresInDays: 366 },
      { name: 'x', scope: 'read', expiresInDays: 1.5 },
    ]) {
      await me('/api/users/me/tokens', { method: 'POST', json }, HTTP_STATUS.BAD_REQUEST);
    }
    const forever = await mint(memberCookie, {
      name: 'Forever',
      scope: 'write',
      expiresInDays: null,
    });
    expect(forever.token.expiresAt).toBeNull();
    const audit = await findAudit((event) => event.detail.startsWith('Forever'));
    expect(audit?.detail).toContain('never expires');
  });

  it('caps the live tokens an account holds, not counting revoked ones', async () => {
    const cookie = await signInAs(TEST_USERNAME, TEST_PASSWORD);
    const me = apiClient(cookie);
    const minted: ApiToken[] = [];
    for (let index = 0; index < API_TOKENS_PER_ACCOUNT; index += 1) {
      const { token } = await mint(cookie, { name: `cap ${String(index)}`, scope: 'read' });
      minted.push(token);
    }
    const refused = await me<{ message: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'one more', scope: 'read' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toContain(`${String(API_TOKENS_PER_ACCOUNT)} live tokens`);
    await me(
      `/api/users/me/tokens/${minted[0]?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    await mint(cookie, { name: 'room again', scope: 'read' });
    await revokeAll(cookie);
  });
});

describe('a bearer token', () => {
  beforeEach(async () => {
    await revokeAll(memberCookie);
  });

  it('reads with a read token, refuses a write with it, and writes with a write token as the account', async () => {
    const reader = await mint(memberCookie, { name: 'reader', scope: 'read' });
    const asReader = tokenClient(reader.secret);
    const { clients } = await asReader<{ clients: unknown[] }>('/api/clients');
    expect(Array.isArray(clients)).toBe(true);
    const refused = await asReader<{ error: string }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Read Only Co' } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.TOKEN_SCOPE);
    const scoped = await findAudit((event) => event.detail.startsWith('read-only'));
    expect(scoped).toMatchObject({ action: 'token_rejected', actorUsername: 'token-user' });
    expect(scoped?.detail).toBe(`read-only, POST refused: reader (${reader.token.prefix}…)`);

    const writer = await mint(memberCookie, { name: 'writer', scope: 'write' });
    const asWriter = tokenClient(writer.secret);
    const { client } = await asWriter<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Scripted Co' } },
      HTTP_STATUS.CREATED,
    );
    const { changes } = await asWriter<{ changes: Change[] }>('/api/history');
    expect(changes.find((change) => change.nodeId === client.id)).toMatchObject({
      username: 'token-user',
      userId: member.id,
    });
    const { user } = await asReader<{ user: User }>('/api/users/me');
    expect(user.id).toBe(member.id);
  });

  it('skips the Origin check (there is no cookie to forge), never sets a cookie, and refuses a cookie beside it', async () => {
    const writer = await mint(memberCookie, { name: 'cross', scope: 'write' });
    const crossSite = await call('/api/clients', {
      method: 'POST',
      json: { name: 'From Elsewhere' },
      bearer: writer.secret,
      headers: { Origin: EVIL_ORIGIN },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.CREATED);
    expect(crossSite.headers.get('Set-Cookie')).toBeNull();
    const withCookie = await call('/api/clients', {
      method: 'POST',
      json: { name: 'From Elsewhere' },
      cookie: memberCookie,
      headers: { Origin: EVIL_ORIGIN },
    });
    expect(withCookie.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await withCookie.json()).toMatchObject({ error: API_ERROR.CSRF });
    const both = await call('/api/clients', { cookie: memberCookie, bearer: writer.secret });
    expect(both.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await both.json()).toMatchObject({ error: API_ERROR.AMBIGUOUS_CREDENTIALS });
    const read = await call('/api/clients', { bearer: writer.secret });
    expect(read.status).toBe(HTTP_STATUS.OK);
    expect(read.headers.get('Set-Cookie')).toBeNull();
  });

  it('refuses an unknown, a foreign, a revoked, and an expired token with 401 and an audit row each', async () => {
    const unknown = `pm_${'x'.repeat(43)}`;
    const notOurs = await call('/api/clients', { bearer: unknown });
    expect(notOurs.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await notOurs.json()).toMatchObject({
      error: API_ERROR.TOKEN_INVALID,
      message: 'This token is not recognized',
    });
    let events = await auditEvents();
    expect(events[0]).toMatchObject({
      action: 'token_rejected',
      actorId: null,
      actorUsername: 'pm_xxxxx…',
      detail: 'not recognized: pm_xxxxx…',
    });
    expect(JSON.stringify(events)).not.toContain(unknown);

    const foreign = await call('/api/clients', { bearer: 'ghp_notoneofours' });
    expect(foreign.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    events = await auditEvents();
    expect(events[0]).toMatchObject({
      action: 'token_rejected',
      actorUsername: '',
      detail: `not a ${env.APP_NAME} token`,
    });
    expect(JSON.stringify(events)).not.toContain('ghp_');

    const revoked = await mint(memberCookie, { name: 'gone', scope: 'read' });
    await apiClient(memberCookie)(
      `/api/users/me/tokens/${revoked.token.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    const { tokens } = await apiClient(memberCookie)<TokenList>('/api/users/me/tokens');
    expect(tokens.find((entry) => entry.id === revoked.token.id)?.revokedAt).not.toBeNull();
    const dead = await call('/api/clients', { bearer: revoked.secret });
    expect(dead.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await dead.json()).toMatchObject({ message: 'This token was revoked' });
    events = await auditEvents();
    expect(events[0]).toMatchObject({
      action: 'token_rejected',
      actorId: member.id,
      actorUsername: 'token-user',
      detail: `revoked: gone (${revoked.token.prefix}…)`,
    });
    expect(events.find((event) => event.action === 'token_revoked')).toMatchObject({
      actorUsername: 'token-user',
      targetUsername: '',
    });

    const expiring = await mint(memberCookie, { name: 'short', scope: 'read', expiresInDays: 1 });
    expect(await statusWith({ bearer: expiring.secret })).toBe(HTTP_STATUS.OK);
    await ageToken(expiring.token.id, 'expires_at', MINUTE_SECONDS);
    const stale = await call('/api/clients', { bearer: expiring.secret });
    expect(stale.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await stale.json()).toMatchObject({ message: 'This token has expired' });
    events = await auditEvents();
    expect(events[0]?.detail).toBe(`expired: short (${expiring.token.prefix}…)`);
    const failures = await env.DB.prepare(
      "SELECT count(*) AS n FROM login_attempts WHERE kind = 'token' AND success = 0",
    ).first<{ n: number }>();
    expect(failures?.n).toBeGreaterThanOrEqual(4);
  });

  it('locks a source that keeps presenting refused tokens, even for a good one', async () => {
    await env.DB.prepare('DELETE FROM login_attempts').run();
    const good = await mint(memberCookie, { name: 'good', scope: 'read' });
    const now = nowSeconds();
    for (let index = 0; index < TOKEN_MAX_FAILURES_PER_IP; index += 1) {
      await recordAttempt(
        env.DB,
        { kind: 'token', ip: 'unknown', subject: 'pm_guess…', success: false },
        now,
      );
    }
    const locked = await call('/api/clients', { bearer: good.secret });
    expect(locked.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(locked.headers.get('Retry-After')).toMatch(/^\d+$/u);
    expect(await locked.json()).toMatchObject({ error: API_ERROR.RATE_LIMITED });
    // The cookie is not what is locked.
    expect(await statusWith({ cookie: memberCookie })).toBe(HTTP_STATUS.OK);
    await env.DB.prepare('DELETE FROM login_attempts').run();
    expect(await statusWith({ bearer: good.secret })).toBe(HTTP_STATUS.OK);
  });

  it('writes the last-used time back only after the touch interval', async () => {
    const { token, secret } = await mint(memberCookie, { name: 'busy', scope: 'read' });
    expect(await lastUsedOf(token.id)).toBeNull();
    await tokenClient(secret)('/api/clients');
    const first = await lastUsedOf(token.id);
    expect(first).not.toBeNull();
    await ageToken(token.id, 'last_used_at', API_TOKEN_TOUCH_INTERVAL_SECONDS - MINUTE_SECONDS);
    const recent = await lastUsedOf(token.id);
    await tokenClient(secret)('/api/clients');
    expect(await lastUsedOf(token.id)).toBe(recent);
    await ageToken(token.id, 'last_used_at', API_TOKEN_TOUCH_INTERVAL_SECONDS + MINUTE_SECONDS);
    const stale = await lastUsedOf(token.id);
    await tokenClient(secret)('/api/clients');
    const touched = await lastUsedOf(token.id);
    expect(Date.parse(touched ?? '')).toBeGreaterThan(Date.parse(stale ?? ''));
    const { tokens } = await apiClient(memberCookie)<TokenList>('/api/users/me/tokens');
    expect(tokens.find((entry) => entry.id === token.id)?.lastUsedAt).not.toBeNull();
  });

  it('holds a token to the password-change rule like a session', async () => {
    const { secret } = await mint(memberCookie, { name: 'handover', scope: 'write' });
    await owner(
      `/api/users/${member.id}/password`,
      { method: 'POST', json: { password: PASSWORD } },
      HTTP_STATUS.NO_CONTENT,
    );
    const held = await call('/api/clients', { bearer: secret });
    expect(held.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await held.json()).toMatchObject({ error: API_ERROR.PASSWORD_CHANGE_REQUIRED });
    // The one route a held session may use is not one a token may use.
    const change = await call('/api/users/me/password', {
      method: 'POST',
      json: { currentPassword: PASSWORD, newPassword: 'another-phrase-2026' },
      bearer: secret,
    });
    expect(change.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await change.json()).toMatchObject({ error: API_ERROR.TOKEN_NOT_ALLOWED });
    await env.DB.prepare('UPDATE users SET must_change_password = 0 WHERE id = ?1')
      .bind(member.id)
      .run();
    memberCookie = await signInAs('token-user', PASSWORD);
    expect(await statusWith({ bearer: secret })).toBe(HTTP_STATUS.OK);
  });

  it.each([
    ['GET', '/api/auth/session'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/auth/login/mfa'],
    ['POST', '/api/auth/logout'],
    ['POST', '/api/auth/reset/request'],
    ['POST', '/api/auth/signup'],
    ['POST', '/api/auth/verify'],
    ['POST', '/api/auth/invitations/lookup'],
    ['POST', '/api/auth/invitations/accept'],
    ['POST', '/api/auth/oidc/google/start'],
    ['GET', '/api/auth/oidc/google/callback'],
    ['GET', '/api/users/me/identities'],
    ['DELETE', '/api/users/me/identities/google'],
    ['POST', '/api/users/me/email/verification'],
    ['GET', '/api/users/me/organizations'],
    ['POST', '/api/users/me/organizations/switch'],
    ['DELETE', '/api/users/me/organizations/:id'],
    ['PUT', '/api/organization/sign-in'],
    ['POST', '/api/organization/terms'],
    ['GET', '/api/organization/keys'],
    ['POST', '/api/organization/keys/rotate'],
    ['GET', '/api/organization/export'],
    ['GET', '/api/organization/export.zip'],
    ['GET', '/api/organization/deletion'],
    ['POST', '/api/organization/deletion'],
    ['DELETE', '/api/organization/deletion'],
    ['GET', '/api/organization/support-grants'],
    ['POST', '/api/organization/support-grants'],
    ['DELETE', '/api/organization/support-grants/:id'],
    ['GET', '/api/platform/organizations'],
    ['GET', '/api/platform/organizations/:id'],
    ['GET', '/api/platform/organizations/:id/support'],
    ['GET', '/api/platform/notices'],
    ['GET', '/api/platform/notices/audience'],
    ['GET', '/api/platform/notices/:id'],
    ['POST', '/api/platform/notices/test'],
    ['POST', '/api/platform/notices'],
    ['GET', '/api/users/me/sessions'],
    ['DELETE', '/api/users/me/sessions'],
    ['POST', '/api/users/me/password'],
    ['POST', '/api/users'],
    ['PATCH', '/api/users/me'],
    ['PUT', '/api/users/me/avatar'],
    ['DELETE', '/api/users/me/avatar'],
    ['POST', '/api/users/transfer'],
    ['PATCH', '/api/users/:id'],
    ['DELETE', '/api/users/:id'],
    ['POST', '/api/users/:id/password'],
    ['DELETE', '/api/users/:id/sessions'],
    ['POST', '/api/invitations'],
    ['POST', '/api/invitations/:id/resend'],
    ['DELETE', '/api/invitations/:id'],
    ['GET', '/api/users/me/mfa'],
    ['POST', '/api/users/me/mfa/setup'],
    ['POST', '/api/users/me/mfa/disable'],
    ['DELETE', '/api/users/:id/mfa'],
    ['GET', '/api/users/me/tokens'],
    ['POST', '/api/users/me/tokens'],
    ['DELETE', '/api/users/me/tokens/:id'],
    ['GET', '/api/users/:id/tokens'],
    ['DELETE', '/api/users/:id/tokens/:id'],
    ['GET', '/api/items/:id/credentials'],
    ['PUT', '/api/items/:id/credentials'],
    ['GET', '/api/properties/:id/access'],
    ['PUT', '/api/properties/:id/access'],
    ['DELETE', '/api/properties/:id/access'],
    ['GET', '/api/clients/:id/vault'],
    ['POST', '/api/clients/:id/vault'],
    ['GET', '/api/vault/:id/reveal'],
    ['PUT', '/api/vault/:id'],
    ['DELETE', '/api/vault/:id'],
    ['POST', '/api/credentials/rotate'],
  ])('is turned away from %s %s before anything looks at it', async (method, pattern) => {
    const { secret } = await mint(memberCookie, { name: 'reserved', scope: 'write' });
    const path = pattern.replaceAll(':id', member.id);
    const init = { method, bearer: secret, ...(method === 'GET' ? {} : { json: {} }) };
    const response = await call(path, init);
    expect(response.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await response.json()).toMatchObject({ error: API_ERROR.TOKEN_NOT_ALLOWED });
    // Even a token nobody minted gets the same answer: the route, not the token, is judged.
    const stranger = await call(path, { ...init, bearer: 'pm_not-a-token' });
    expect(stranger.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await stranger.json()).toMatchObject({ error: API_ERROR.TOKEN_NOT_ALLOWED });
  });
});

describe('the accounts and the invitations', () => {
  it('stay readable with a token, which can never change them', async () => {
    const { secret } = await mint(await login(), { name: 'account reader', scope: 'write' });
    const asOwner = tokenClient(secret);
    const { users } = await asOwner<{ users: { id: string; username: string }[] }>('/api/users');
    expect(users.map((user) => user.username)).toContain('token-user');
    const { user } = await asOwner<{ user: { username: string } }>('/api/users/me');
    expect(user.username).toBe(TEST_USERNAME);
    await asOwner('/api/invitations');
    // Refused before the route: the role a write token's owner could hand out stays as it was.
    const refused = await asOwner<{ error: string }>(
      `/api/users/${member.id}`,
      { method: 'PATCH', json: { role: 'admin' } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.TOKEN_NOT_ALLOWED);
    const after = await asOwner<{ users: User[] }>('/api/users');
    expect(after.users.find((entry) => entry.id === member.id)?.role).toBe('user');
  });
});

describe('managers', () => {
  beforeEach(async () => {
    await revokeAll(memberCookie);
  });

  it('lets a manager list and revoke someone’s tokens, never the owner’s, and a user nobody’s', async () => {
    const { token } = await mint(memberCookie, { name: 'managed', scope: 'read' });
    const { tokens } = await owner<TokenList>(`/api/users/${member.id}/tokens`);
    expect(tokens.some((entry) => entry.id === token.id)).toBe(true);
    await owner(
      `/api/users/${member.id}/tokens/${token.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    await owner(
      `/api/users/${member.id}/tokens/${token.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    const revoked = await findAudit(
      (event) => event.action === 'token_revoked' && event.targetId === member.id,
    );
    expect(revoked).toMatchObject({ actorUsername: TEST_USERNAME, targetUsername: 'token-user' });
    expect(revoked?.detail).toContain('managed');

    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    const asMember = apiClient(memberCookie);
    await asMember(`/api/users/${ownerRecord?.id ?? ''}/tokens`, {}, HTTP_STATUS.FORBIDDEN);
    await asMember(`/api/users/${member.id}/tokens`, {}, HTTP_STATUS.FORBIDDEN);
    const admin = await addAccount(owner, 'token-admin', PASSWORD, 'admin');
    const asAdmin = apiClient(await signInAs(admin.username, PASSWORD));
    await asAdmin(`/api/users/${ownerRecord?.id ?? ''}/tokens`, {}, HTTP_STATUS.FORBIDDEN);
    await asAdmin(`/api/users/${member.id}/tokens`);
    await owner(
      '/api/users/00000000-0000-4000-8000-000000000000/tokens',
      {},
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('cannot revoke someone else’s token through /me, and tokens go with their account', async () => {
    const { token, secret } = await mint(memberCookie, { name: 'orphan', scope: 'read' });
    await owner(`/api/users/me/tokens/${token.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const leaver = await addAccount(owner, 'token-leaver', PASSWORD);
    const leaverToken = await mint(await signInAs('token-leaver', PASSWORD), {
      name: 'left',
      scope: 'read',
    });
    expect(await statusWith({ bearer: leaverToken.secret })).toBe(HTTP_STATUS.OK);
    await owner(`/api/users/${leaver.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await statusWith({ bearer: leaverToken.secret })).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await statusWith({ bearer: secret })).toBe(HTTP_STATUS.OK);
  });
});
