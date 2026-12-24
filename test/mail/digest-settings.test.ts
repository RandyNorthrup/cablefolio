// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../../shared/constants.ts';
import { getSubscription } from '../../worker/db/digests.ts';
import { TEST_PASSWORD } from '../fixtures.ts';
import { type ApiClient, apiClient, call, login } from '../helpers.ts';
import type { AuditList } from '../../shared/schemas/audit.ts';
import type { DigestSettings } from '../../shared/schemas/digest.ts';
import type { User } from '../../shared/schemas/user.ts';

// The expiry digest's setting on a Worker with mail set up (the `worker-mail`
// project): a person turns it on, changes how often, and turns it off; it needs
// an email address on the account; each change is audited; and the address it
// was turned on from is kept for the mail's links.

let api: ApiClient;
let me: User;

beforeAll(async () => {
  api = apiClient(await login());
  ({ user: me } = await api<{ user: User }>('/api/users/me'));
});

describe('the digest setting with mail set up', () => {
  it('asks for an email address first, then turns on, changes, and turns off', async () => {
    const before = await api<DigestSettings>('/api/users/me/digest');
    expect(before).toMatchObject({ frequency: 'off', mail: true, email: '', lastSentAt: null });
    const noAddress = await call('/api/users/me/digest', {
      method: 'PUT',
      cookie: await login(),
      json: { frequency: 'weekly' },
    });
    expect(noAddress.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await noAddress.text()).toContain('Add an email address');
    await api('/api/users/me', {
      method: 'PATCH',
      json: { email: 'me@example.com', currentPassword: TEST_PASSWORD },
    });
    const weekly = await api<DigestSettings>('/api/users/me/digest', {
      method: 'PUT',
      json: { frequency: 'weekly' },
    });
    expect(weekly).toMatchObject({ frequency: 'weekly', email: 'me@example.com' });
    expect(await getSubscription(env.DB, DEFAULT_ORGANIZATION_ID, me.id)).toMatchObject({
      frequency: 'weekly',
      origin: 'http://localhost',
    });
    await api('/api/users/me/digest', { method: 'PUT', json: { frequency: 'monthly' } });
    const monthly = await getSubscription(env.DB, DEFAULT_ORGANIZATION_ID, me.id);
    expect(monthly?.frequency).toBe('monthly');
    const off = await api<DigestSettings>('/api/users/me/digest', {
      method: 'PUT',
      json: { frequency: 'off' },
    });
    expect(off.frequency).toBe('off');
    expect(await getSubscription(env.DB, DEFAULT_ORGANIZATION_ID, me.id)).toBeNull();
    const { events } = await api<AuditList>('/api/audit?action=digest_changed');
    expect(events.map((event) => event.detail)).toEqual(['off', 'monthly', 'weekly']);
  });
});
