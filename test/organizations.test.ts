// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../shared/constants.ts';
import { addMembershipStatement } from '../worker/db/memberships.ts';
import { type ApiClient, apiClient, call, errorCode, login, signInAs } from './helpers.ts';
import { createTenant, type Tenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { MembershipEntry, Organization } from '../shared/schemas/organization.ts';
import type { User } from '../shared/schemas/user.ts';

// A person in more than one organization: the switcher moves the session
// server-side, only into an organization the person belongs to, audited there;
// leaving one is refused to its owner and for the last one; and the
// organization's sign-in setting (trusting a provider's own second factor) is a
// manager's, audited, and Business-tier.

const PASSWORD = 'two houses phrase 2026';

let owner: ApiClient;

beforeAll(async () => {
  owner = apiClient(await login());
});

/** A default-organization user who is also a user of `tenant`. */
async function twoOrganisations(tenant: Tenant): Promise<{ user: User; cookie: string }> {
  const { user } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: `two-${crypto.randomUUID().slice(0, 6)}`,
        email: '',
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await addMembershipStatement(env.DB, {
    organizationId: tenant.organizationId,
    userId: user.id,
    role: 'user',
    clientScope: null,
    invitedBy: tenant.ownerId,
  }).run();
  return { user, cookie: await signInAs(user.username, PASSWORD) };
}

/** What a session says of the sections only some installations list in Settings. */
async function listedFor(api: ApiClient): Promise<{ billing: boolean; tenants: boolean }> {
  const { billing, tenants } = await api<{ billing: boolean; tenants: boolean }>(
    '/api/auth/session',
  );
  return { billing, tenants };
}

describe('what a session says of the installation', () => {
  // First in the file, while the installation holds no organization but its own.
  it('names billing where there is a plan, and other organizations only to those who run them', async () => {
    expect(await listedFor(owner)).toEqual({ billing: false, tenants: false });
    const tenant = await createTenant(`plan-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'pro',
    });
    expect(await listedFor(owner)).toEqual({ billing: false, tenants: true });
    expect(await listedFor(tenant.api)).toEqual({ billing: true, tenants: false });
    // A member who manages nothing is not told that there are others.
    const { cookie } = await twoOrganisations(tenant);
    expect(await listedFor(apiClient(cookie))).toEqual({ billing: false, tenants: false });
  });
});

describe('the organization switcher', () => {
  it('lists the person’s organizations and moves the session into one of them, audited there', async () => {
    const tenant = await createTenant(`switch-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    const { cookie } = await twoOrganisations(tenant);
    const me = apiClient(cookie);
    const { organizations } = await me<{ organizations: MembershipEntry[] }>(
      '/api/users/me/organizations',
    );
    expect(organizations.map((entry) => [entry.organizationId, entry.current])).toEqual([
      [DEFAULT_ORGANIZATION_ID, true],
      [tenant.organizationId, false],
    ]);
    await me(
      '/api/users/me/organizations/switch',
      { method: 'POST', json: { organizationId: tenant.organizationId } },
      HTTP_STATUS.NO_CONTENT,
    );
    const status = await me<{ organizationId: string; organizationName: string }>(
      '/api/auth/session',
    );
    expect(status.organizationId).toBe(tenant.organizationId);
    // What the session reads is the new organization's: its clients, not the
    // default one's.
    const { organization } = await me<{ organization: Organization }>('/api/organization');
    expect(organization.id).toBe(tenant.organizationId);
    const { events } = await tenant.api<{ events: AuditEvent[] }>(
      '/api/audit?action=organization_switched',
    );
    expect(events).toHaveLength(1);
  });

  it('refuses to move a session into an organization the person does not belong to', async () => {
    const tenant = await createTenant(`stranger-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    const refused = await call('/api/users/me/organizations/switch', {
      method: 'POST',
      cookie: await login(),
      json: { organizationId: tenant.organizationId },
    });
    expect(refused.status).toBe(HTTP_STATUS.NOT_FOUND);
    const { organizationId } = await owner<{ organizationId: string }>('/api/auth/session');
    expect(organizationId).toBe(DEFAULT_ORGANIZATION_ID);
  });
});

describe('leaving an organization', () => {
  it('takes the person out of it and ends their sessions there, moving this one to another', async () => {
    const tenant = await createTenant(`leave-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    const { cookie, user } = await twoOrganisations(tenant);
    const me = apiClient(cookie);
    await me(
      '/api/users/me/organizations/switch',
      { method: 'POST', json: { organizationId: tenant.organizationId } },
      HTTP_STATUS.NO_CONTENT,
    );
    await me(
      `/api/users/me/organizations/${tenant.organizationId}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    const { organizationId } = await me<{ organizationId: string }>('/api/auth/session');
    expect(organizationId).toBe(DEFAULT_ORGANIZATION_ID);
    const { users } = await tenant.api<{ users: User[] }>('/api/users');
    expect(users.some((member) => member.id === user.id)).toBe(false);
    const { events } = await tenant.api<{ events: AuditEvent[] }>(
      '/api/audit?action=organization_left',
    );
    expect(events).toHaveLength(1);
    // The default organization is now their only one: leaving it is refused.
    const last = await call(`/api/users/me/organizations/${DEFAULT_ORGANIZATION_ID}`, {
      method: 'DELETE',
      cookie,
    });
    expect(last.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await last.text()).toContain('only organization');
  });

  it('refuses the owner, who hands ownership on first', async () => {
    const tenant = await createTenant(`owned-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    await addMembershipStatement(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      userId: tenant.ownerId,
      role: 'user',
      clientScope: null,
      invitedBy: null,
    }).run();
    const refused = await call(`/api/users/me/organizations/${tenant.organizationId}`, {
      method: 'DELETE',
      cookie: tenant.cookie,
    });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await refused.text()).toContain('transfer ownership');
  });
});

describe('the organization’s sign-in setting', () => {
  it('is a manager’s, audited, and comes with the Business tier', async () => {
    const pro = await createTenant(`pro-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'pro',
    });
    const refused = await call('/api/organization/sign-in', {
      method: 'PUT',
      cookie: pro.cookie,
      json: { trustProviderMfa: true },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(refused)).toBe(API_ERROR.TIER_REQUIRED);
    // Turning it off is never held to a tier.
    await pro.api('/api/organization/sign-in', {
      method: 'PUT',
      json: { trustProviderMfa: false },
    });
    const business = await createTenant(`biz-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'business',
    });
    const { organization } = await business.api<{ organization: Organization }>(
      '/api/organization/sign-in',
      { method: 'PUT', json: { trustProviderMfa: true } },
    );
    expect(organization.trustProviderMfa).toBe(true);
    const { events } = await business.api<{ events: AuditEvent[] }>(
      '/api/audit?action=organization_sign_in_updated',
    );
    expect(events).toHaveLength(1);
    const { cookie } = await twoOrganisations(business);
    const member = apiClient(cookie);
    await member(
      '/api/users/me/organizations/switch',
      { method: 'POST', json: { organizationId: business.organizationId } },
      HTTP_STATUS.NO_CONTENT,
    );
    await member(
      '/api/organization/sign-in',
      { method: 'PUT', json: { trustProviderMfa: false } },
      HTTP_STATUS.FORBIDDEN,
    );
  });
});
