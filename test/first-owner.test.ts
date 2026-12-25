// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../shared/constants.ts';
import { billingWorker } from './billing/worker.ts';
import { TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { apiClient, call, login } from './helpers.ts';
import { freshAddress, freshStart, linkIn, statusOf, tokenIn } from './identity.ts';
import { createTenant } from './tenancy.ts';
import type { User } from '../shared/schemas/user.ts';

// Who runs the installation keeps their account however many people come first:
// it is made from the configured login before the first sign-up is, and at a
// sign-in while the installation's own organization has nobody. A username
// somebody already has is left to them, and keeps nobody from signing in.

const PASSWORD = 'first-comer-phrase-2026';
const worker = billingWorker();

beforeEach(async () => {
  await freshStart(worker);
  await env.DB.prepare('DELETE FROM users').run();
});

async function signIn(username: string, password: string): Promise<Response> {
  return await call('/api/auth/login', { method: 'POST', json: { username, password } });
}

/** Everybody in the installation's own organization, as its owner sees them. */
async function ownPeople(): Promise<[string, string][]> {
  expect(await statusOf(signIn(TEST_USERNAME, TEST_PASSWORD))).toBe(HTTP_STATUS.NO_CONTENT);
  const owner = apiClient(await login());
  const { users } = await owner<{ users: User[] }>('/api/users');
  return users.map((user) => [user.username, user.role]);
}

describe('the owner of the installation', () => {
  it('has their account and username when somebody signs up before their first sign-in', async () => {
    const email = `${TEST_USERNAME}@${freshAddress('x').split('@', 2)[1] ?? ''}`;
    await worker.call('/api/auth/signup', {
      method: 'POST',
      json: { email, password: PASSWORD, organizationName: 'Harbor IT', displayName: 'Ana Ruiz' },
    });
    const token = tokenIn(linkIn(worker.mails[0]));
    const verified = worker.call('/api/auth/verify', { method: 'POST', json: { token } });
    expect(await statusOf(verified)).toBe(HTTP_STATUS.OK);
    expect(await ownPeople()).toEqual([[TEST_USERNAME, 'owner']]);
    // The first comer signs in too, to an organization of their own.
    expect(await statusOf(signIn(email, PASSWORD))).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('gets their account at a sign-in where other organizations have people and this one has nobody', async () => {
    await createTenant('harbor', PASSWORD);
    expect(await ownPeople()).toEqual([[TEST_USERNAME, 'owner']]);
  });

  it('does not take a username somebody has, and that keeps nobody out', async () => {
    const tenant = await createTenant('quay', PASSWORD);
    // Signing its owner in made the operator's account; as it was before anybody did.
    await env.DB.prepare('DELETE FROM users WHERE username = ?1').bind(TEST_USERNAME).run();
    await env.DB.prepare(
      'UPDATE users SET username = ?1 WHERE id = (SELECT user_id FROM memberships WHERE organization_id = ?2)',
    )
      .bind(TEST_USERNAME, tenant.organizationId)
      .run();
    expect(await statusOf(signIn(TEST_USERNAME, PASSWORD))).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await statusOf(signIn(TEST_USERNAME, TEST_PASSWORD))).toBe(HTTP_STATUS.UNAUTHORIZED);
    const own = await env.DB.prepare(
      'SELECT count(*) AS n FROM memberships WHERE organization_id = ?1',
    )
      .bind(DEFAULT_ORGANIZATION_ID)
      .first<{ n: number }>();
    expect(own?.n).toBe(0);
  });
});
