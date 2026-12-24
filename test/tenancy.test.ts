// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createExecutionContext, createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CRON_INTERVAL_SECONDS,
  DEFAULT_ORGANIZATION_ID,
  GEOCODE_LOOKUPS_PER_HOUR,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  ORGANIZATION_OBJECT_PREFIX,
  ORGANIZATION_QUOTA_ACCOUNTS,
  SCHEDULED_BACKUPS_MAX_MS,
} from '../shared/constants.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { recordAttempt } from '../worker/db/login-attempts.ts';
import { addMembershipStatement } from '../worker/db/memberships.ts';
import { listOrganizationIds } from '../worker/db/organizations.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { createUser } from '../worker/db/users.ts';
import worker, { scheduledFor } from '../worker/index.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { photoForm } from './site.ts';
import { buildEstate, createTenant, type Estate, type Tenant } from './tenancy.ts';
import { RECEIVER_ORIGIN, type ReceivedRequest } from './webhooks/fake-receiver.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { SessionStatus, User } from '../shared/schemas/user.ts';

// What each organization keeps to itself beyond the routes the isolation suite
// walks: the role and the scope come from the membership, a person can belong
// to two organizations without either reaching the other through them, and the
// webhooks, the audit log, the quotas, the scheduled jobs, and the bucket keys
// are each one organization's.

const OTHER_PASSWORD = 'tenancy zeta phrase long 2';
const SHARED_PASSWORD = 'tenancy both phrase long 3';
const PHOTO_EDGE = 320;
const THUMB_EDGE = 80;
const WAIT = { timeout: 5000, interval: 50 };

afterEach(() => {
  vi.restoreAllMocks();
});

let owner: ApiClient;
let ownEstate: Estate;
let other: Tenant;
let otherEstate: Estate;

beforeAll(async () => {
  owner = apiClient(await login());
  ownEstate = await buildEstate(owner, 'Alpha');
  other = await createTenant('zeta', OTHER_PASSWORD);
  otherEstate = await buildEstate(other.api, 'Zeta');
});

/** What the fake receiver was sent at a webhook's path. */
async function received(path: string): Promise<ReceivedRequest[]> {
  const response = await fetch(`${RECEIVER_ORIGIN}/_received?path=${encodeURIComponent(path)}`);
  return await response.json<ReceivedRequest[]>();
}

describe('the membership is the role and the scope', () => {
  it('opens the session into the organization and says which', async () => {
    const status = await other.api<SessionStatus>('/api/auth/session');
    expect(status).toMatchObject({
      authenticated: true,
      role: 'owner',
      organizationId: other.organizationId,
      organizationName: 'Tenant zeta',
    });
    const mine = await owner<SessionStatus>('/api/auth/session');
    expect(mine.organizationId).toBe(DEFAULT_ORGANIZATION_ID);
  });

  it('reads the role from the membership, never from the account’s own columns', async () => {
    // Another organization's owner keeps the plain user's values in `users`
    // (0106 mirrors the default organization's membership only)…
    const row = await env.DB.prepare('SELECT role, portal FROM users WHERE id = ?1')
      .bind(other.ownerId)
      .first<{ role: string; portal: number }>();
    expect(row).toEqual({ role: 'user', portal: 0 });
    // …and manages its own organization's accounts all the same.
    const { users } = await other.api<{ users: User[] }>('/api/users');
    expect(users.map((user) => user.role).toSorted()).toEqual(['owner', 'user']);
  });

  it('keeps the default organization’s membership on the account’s columns', async () => {
    const { user } = await owner<{ user: User }>(`/api/users/${ownEstate.member}`, {
      method: 'PATCH',
      json: { role: 'admin' },
    });
    expect(user.role).toBe('admin');
    const row = await env.DB.prepare('SELECT role FROM users WHERE id = ?1')
      .bind(ownEstate.member)
      .first<{ role: string }>();
    expect(row?.role).toBe('admin');
  });

  it('signs a member out of an organization they were taken out of', async () => {
    const { user } = await other.api<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'zeta-leaver',
          email: '',
          role: 'user',
          password: 'leaving phrase long enough 4',
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const leaver = await signInAs('zeta-leaver', 'leaving phrase long enough 4');
    const before = await call('/api/clients', { cookie: leaver });
    expect(before.status).toBe(HTTP_STATUS.OK);
    await env.DB.prepare('DELETE FROM memberships WHERE user_id = ?1 AND organization_id = ?2')
      .bind(user.id, other.organizationId)
      .run();
    const after = await call('/api/clients', { cookie: leaver });
    expect(after.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});

describe('a person in two organizations', () => {
  let shared: User;

  beforeAll(async () => {
    // A member of the default organization first, so a session opens there, and
    // an admin of the other organization too.
    const account = await createUser(env.DB, DEFAULT_ORGANIZATION_ID, {
      username: 'both-orgs',
      email: 'both@example.test',
      role: 'user',
      passwordHash: await hashPassword(SHARED_PASSWORD),
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
    await addMembershipStatement(env.DB, {
      organizationId: other.organizationId,
      userId: account.id,
      role: 'admin',
      clientScope: null,
      invitedBy: other.ownerId,
    }).run();
    shared = account;
  });

  it('acts in the session’s organization with that membership’s role alone', async () => {
    const api = apiClient(await signInAs('both-orgs', SHARED_PASSWORD));
    const status = await api<SessionStatus>('/api/auth/session');
    expect(status).toMatchObject({ organizationId: DEFAULT_ORGANIZATION_ID, role: 'user' });
    // A user here, so the accounts page is a manager's and refused…
    await api('/api/users', {}, HTTP_STATUS.FORBIDDEN);
    // …and the other organization's records are not there, admin of it or not.
    await api(`/api/clients/${otherEstate.client}`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('is not the other organization’s to take over: password, second factor, email', async () => {
    await other.api(
      `/api/users/${shared.id}/password`,
      { method: 'POST', json: { password: 'taken-over-phrase-long-5' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await other.api(
      `/api/users/${shared.id}`,
      { method: 'PATCH', json: { email: 'attacker@example.test' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await other.api(`/api/users/${shared.id}/mfa`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    // The person still signs in with their own password.
    expect(await signInAs('both-orgs', SHARED_PASSWORD)).not.toBe('');
  });

  it('is taken out of one organization without losing the account the other relies on', async () => {
    await other.api(`/api/users/${shared.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await other.api(`/api/users/${shared.id}/avatar`, {}, HTTP_STATUS.NOT_FOUND);
    const api = apiClient(await signInAs('both-orgs', SHARED_PASSWORD));
    const { user } = await api<{ user: User }>('/api/users/me');
    expect(user.id).toBe(shared.id);
  });
});

/** Run the cron handler for the run at `seconds`; the lines it logged. */
async function linesOfRun(
  seconds: number,
): Promise<{ message: string; detail: string; event: string }[]> {
  const spies = (['info', 'warn'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {
      // Read below rather than printed.
    }),
  );
  await worker.scheduled(
    createScheduledController({ scheduledTime: new Date(seconds * MILLISECONDS_PER_SECOND) }),
    env,
    createExecutionContext(),
  );
  const lines = spies
    .flatMap((spy) => spy.mock.calls)
    .map(
      (args) => JSON.parse(String(args[0])) as { message: string; detail: string; event: string },
    );
  vi.restoreAllMocks();
  return lines;
}

describe('per-organization platform concerns', () => {
  it('delivers each organization’s webhook events to its own hooks alone', async () => {
    const theirs = await vi.waitFor(async () => {
      const entries = await received(otherEstate.hookPath);
      expect(entries.length).toBeGreaterThan(0);
      return entries;
    }, WAIT);
    expect(theirs.some((entry) => entry.body.includes(otherEstate.client))).toBe(true);
    const ours = await vi.waitFor(async () => {
      const entries = await received(ownEstate.hookPath);
      expect(entries.length).toBeGreaterThan(0);
      return entries;
    }, WAIT);
    const crossed = [
      ...ours.filter((entry) => entry.body.toLowerCase().includes('zeta')),
      ...theirs.filter((entry) => entry.body.toLowerCase().includes('alpha')),
    ];
    expect(crossed).toEqual([]);
  });

  it('keeps each organization’s audit log to itself, and the platform’s events to the operator', async () => {
    await call('/api/auth/login', {
      method: 'POST',
      json: { username: 'nobody-at-all', password: 'wrong-phrase-long-enough' },
    });
    const ours = await owner<AuditList>('/api/audit');
    const theirs = await other.api<AuditList>('/api/audit');
    const names = (list: AuditList) => list.events.map((event) => event.actorUsername);
    expect(names(theirs)).toContain('zeta-owner');
    expect(names(theirs)).not.toContain('tester');
    expect(names(ours)).not.toContain('zeta-owner');
    // A sign-in under a username nobody has belongs to no organization: the
    // operator reads it in the default organization's log, nobody else does.
    expect(names(ours)).toContain('nobody-at-all');
    expect(names(theirs)).not.toContain('nobody-at-all');
  });

  it('counts a quota against the organization as well as the account', async () => {
    const now = nowSeconds();
    // Five accounts' worth of lookups, spent by someone else in the
    // organization.
    for (
      let index = 0;
      index < GEOCODE_LOOKUPS_PER_HOUR * ORGANIZATION_QUOTA_ACCOUNTS;
      index += 1
    ) {
      await recordAttempt(
        env.DB,
        {
          kind: 'geocode',
          ip: 'test',
          subject: 'someone-else',
          success: true,
          organizationId: other.organizationId,
        },
        now,
      );
    }
    const refused = await call('/api/geocode/address?q=1%20Main%20Street', {
      cookie: other.cookie,
    });
    expect(refused.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    // The other organization's budget is its own.
    const allowed = await call('/api/geocode/address?q=1%20Main%20Street', {
      cookie: await login(),
    });
    expect(allowed.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
  });

  it('runs the scheduled jobs per organization, each over its own rows', async () => {
    const expired = '2000-01-01T00:00:00.000Z';
    const keyOf = () =>
      env.DB.prepare(
        `INSERT INTO idempotency_keys (key, user_id, method, path, state, status, response, created_at, expires_at, organization_id)
         VALUES (?1, ?2, 'POST', '/api/clients', 'complete', 201, '{}', ?3, ?3, ?4)`,
      );
    const ownKey = crypto.randomUUID();
    const otherKey = crypto.randomUUID();
    const { userId } = await owner<SessionStatus & { userId: string }>('/api/auth/session');
    await env.DB.batch([
      keyOf().bind(ownKey, userId, expired, DEFAULT_ORGANIZATION_ID),
      keyOf().bind(otherKey, other.ownerId, expired, other.organizationId),
    ]);
    const left = async (): Promise<string[]> => {
      const rows = await env.DB.prepare(
        'SELECT key FROM idempotency_keys WHERE key IN (?1, ?2) ORDER BY key',
      )
        .bind(ownKey, otherKey)
        .all<{ key: string }>();
      return rows.results.map((row) => row.key);
    };
    await scheduledFor(env, other.organizationId, nowSeconds());
    expect(await left()).toEqual([ownKey]);
    await scheduledFor(env, DEFAULT_ORGANIZATION_ID, nowSeconds());
    expect(await left()).toEqual([]);
  });

  it('gives every organization its turn when one before it fails, and logs whose failed', async () => {
    const [broken] = await listOrganizationIds(env.DB);
    expect(broken).not.toBe(other.organizationId);
    const expired = '2000-01-01T00:00:00.000Z';
    const key = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO idempotency_keys (key, user_id, method, path, state, status, response, created_at, expires_at, organization_id)
       VALUES (?1, ?2, 'POST', '/api/clients', 'complete', 201, '{}', ?3, ?3, ?4)`,
    )
      .bind(key, other.ownerId, expired, other.organizationId)
      .run();
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql);
      const bind = statement.bind.bind(statement);
      return Object.assign(statement, {
        bind: (...values: unknown[]) => {
          if (values.includes(broken)) {
            throw new Error('D1_ERROR: this organization’s rows do not read');
          }
          return bind(...values);
        },
      });
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      // Read below rather than printed.
    });
    const run = worker.scheduled(
      createScheduledController({ scheduledTime: new Date() }),
      env,
      createExecutionContext(),
    );
    await expect(run).rejects.toThrow('The scheduled work failed for 1 organization');
    const lines = errors.mock.calls.map((args) => JSON.parse(String(args[0])) as unknown);
    vi.restoreAllMocks();
    // A line for each of its jobs: one that fails costs the ones after it nothing.
    expect(lines).toContainEqual(expect.objectContaining({ job: 'settled the plan' }));
    expect(lines).toContainEqual(expect.objectContaining({ job: 'ran due backups' }));
    for (const line of lines) {
      expect(line).toMatchObject({ event: 'scheduled', organizationId: broken, name: 'Error' });
    }
    const left = await env.DB.prepare('SELECT key FROM idempotency_keys WHERE key = ?1')
      .bind(key)
      .first();
    expect(left).toBeNull();
  });

  it('starts each run from another organization', async () => {
    const organizationIds = await listOrganizationIds(env.DB);
    const start = Math.floor(nowSeconds() / CRON_INTERVAL_SECONDS) * CRON_INTERVAL_SECONDS;
    const turns: string[] = [];
    for (let run = 0; run < organizationIds.length; run += 1) {
      const lines = await linesOfRun(start + run * CRON_INTERVAL_SECONDS);
      const first = lines.find((line) => line.message === 'looked at the deletion');
      turns.push(first?.detail.split(':', 1)[0] ?? '');
    }
    expect(turns.toSorted()).toEqual(organizationIds.toSorted());
  });

  it('leaves retries and backups to the next run when time runs out, never the rest', async () => {
    const organizationIds = await listOrganizationIds(env.DB);
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => {
      clock += SCHEDULED_BACKUPS_MAX_MS;
      return clock;
    });
    const lines = await linesOfRun(nowSeconds());
    const said = (message: string) => lines.filter((line) => line.message === message);
    expect(said('looked at the deletion')).toHaveLength(organizationIds.length);
    expect(said('sent due digests')).toHaveLength(organizationIds.length);
    expect(said('retried due deliveries')).toEqual([]);
    expect(said('ran due backups')).toEqual([]);
    expect(said('left the rest to the next run')).toHaveLength(2);
  });

  it('keeps a new object under its organization’s folder, and serves it only there', async () => {
    const { photo } = await other.api<{ photo: { id: string } }>(
      `/api/rooms/${otherEstate.room}/photos`,
      {
        method: 'POST',
        body: photoForm(jpegHeader(PHOTO_EDGE, PHOTO_EDGE), jpegHeader(THUMB_EDGE, THUMB_EDGE)),
      },
      HTTP_STATUS.CREATED,
    );
    const listed = await env.PHOTOS.list({
      prefix: `${ORGANIZATION_OBJECT_PREFIX}/${other.organizationId}/photos/room/${otherEstate.room}/${photo.id}`,
    });
    expect(listed.objects).toHaveLength(2);
    const row = await env.DB.prepare('SELECT r2_key FROM photos WHERE id = ?1')
      .bind(photo.id)
      .first<{ r2_key: string }>();
    expect(row?.r2_key.startsWith(`${ORGANIZATION_OBJECT_PREFIX}/${other.organizationId}/`)).toBe(
      true,
    );
    const theirs = await call(`/api/photos/${photo.id}/file`, { cookie: other.cookie });
    expect(theirs.status).toBe(HTTP_STATUS.OK);
    const ours = await call(`/api/photos/${photo.id}/file`, { cookie: await login() });
    expect(ours.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('numbers each organization’s clients by its own scheme', async () => {
    const ours = await owner<{ client: { identifier: string } }>(
      `/api/clients/${ownEstate.client}`,
    );
    const theirs = await other.api<{ client: { identifier: string } }>(
      `/api/clients/${otherEstate.client}`,
    );
    // The first client of each organization is its CL01.
    expect([ours.client.identifier, theirs.client.identifier]).toEqual(['CL01', 'CL01']);
  });
});
