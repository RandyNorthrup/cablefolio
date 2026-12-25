// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  BEARER_SCHEME,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  SECONDS_PER_DAY,
} from '../shared/constants.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { app } from '../worker/index.ts';
import {
  as,
  billingWorker,
  organizationOf,
  stripeRequests,
  stripeToken,
} from './billing/worker.ts';
import { addAccount, apiClient, errorCode, login, signInAs } from './helpers.ts';
import { freshStart, type IdentityWorker, jsonOf, statusOf } from './identity.ts';
import { createSite } from './site.ts';
import {
  buildEstate,
  createTenant,
  type Estate,
  pathsOf,
  setOrganizationColumns,
  type Tenant,
} from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { CredentialRequest } from '../shared/schemas/credential-request.ts';
import type { Organization } from '../shared/schemas/organization.ts';
import type { SecretLink } from '../shared/schemas/secret-link.ts';
import type { ShareLink } from '../shared/schemas/share-link.ts';
import type { OrganizationTerms } from '../shared/schemas/terms.ts';
import type { SessionStatus, User } from '../shared/schemas/user.ts';
import type { VaultEntry } from '../shared/schemas/vault.ts';

// The hosted service's terms, through the real Worker with TERMS set in an env
// of its own (the suite's leaves it out, as a self-hosted installation does):
//   - without TERMS nobody is asked to agree to anything, and the
//     installation's own organization never is;
//   - until an owner or organization-wide admin has agreed, every write is
//     refused 403 `terms_required` whatever the route, but for a person's own
//     account, agreeing, and having the organization deleted; reads and the
//     client portal go on;
//   - agreeing names the version in force, is recorded with who and when, and
//     again changes nothing; a later version is told of and refuses nothing;
//   - one organization's agreement is no other's;
//   - Checkout asks for the same agreement, and says that the plan renews.

const PASSWORD = 'terms phrase for these tests';
const LINKS = {
  termsUrl: 'https://service.example/terms/',
  dpaUrl: 'https://service.example/dpa/',
  privacyUrl: 'https://service.example/privacy/',
};
const VERSION = '2026-12-25';
const NEXT_VERSION = '2027-06-01';
const ACCEPT = '/api/organization/terms';

/** The Worker with these terms in force. */
function withTerms(version: string): IdentityWorker {
  return billingWorker({ TERMS: JSON.stringify({ version, ...LINKS }) });
}

let worker: IdentityWorker;
let later: IdentityWorker;
let ownerCookie = '';

beforeAll(async () => {
  worker = withTerms(VERSION);
  later = withTerms(NEXT_VERSION);
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  ownerCookie = await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

async function tenantOnPro(): Promise<Tenant> {
  return await createTenant(`terms-${stripeToken()}`, PASSWORD, { tier: 'pro' });
}

async function accept(through: IdentityWorker, cookie: string, version: string): Promise<Response> {
  return await as(through, cookie, ACCEPT, 'POST', { version });
}

/** Where the organization stands with the terms, as a member of it reads it. */
async function termsOf(through: IdentityWorker, cookie: string): Promise<OrganizationTerms | null> {
  const { terms } = await organizationOf(through, cookie);
  return terms;
}

async function acceptances(cookie: string): Promise<AuditEvent[]> {
  const { events } = await apiClient(cookie)<{ events: AuditEvent[] }>(
    '/api/audit?action=terms_accepted',
  );
  return events;
}

/** A write any staff account may make: whether the organization's writes are open. */
async function writes(through: IdentityWorker, cookie: string): Promise<number> {
  return await statusOf(as(through, cookie, '/api/clients', 'POST', { name: 'Harbor Co' }));
}

/** An account of the tenant's, made while nothing asks for terms; its session cookie. */
async function memberOf(tenant: Tenant, role: 'admin' | 'user'): Promise<string> {
  const username = `terms-${role}-${stripeToken()}`;
  await addAccount(tenant.api, username, PASSWORD, role);
  return await signInAs(username, PASSWORD);
}

/** An account of the tenant's limited to one client: an admin of that client, or its portal sign-in. */
async function limitedTo(
  tenant: Tenant,
  client: string,
  role: 'admin' | 'client',
): Promise<string> {
  const username = `terms-${role}-${stripeToken()}`;
  await tenant.api<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username,
        email: '',
        role,
        password: PASSWORD,
        mustChangePassword: false,
        clientScope: client,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return await signInAs(username, PASSWORD);
}

/** The writes an organization still makes before it has agreed, beside `/api/users/me`. */
const OPEN_WRITES = new Set([
  'POST /api/organization/terms',
  'POST /api/organization/deletion',
  'DELETE /api/organization/deletion',
]);
/** Routes that take no session cookie: signing in, Stripe's webhook, and the MCP endpoint, which takes a token. */
const NO_SESSION = /^\/api\/(?:auth|billing|mcp)(?:\/|$)/u;
const WRITING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The kinds no estate holds, which the guard before the terms looks up all the same. */
const SHARED_GROUP = /^\/api\/(?<group>[\w-]+)\/:id(?=\/|$)/u;
/** Ids that are not looked up before the terms are, so any will do. */
const UNPLACED = /:tokenId|(?<=\/support-grants\/):id/u;

/** Every write the app takes from a signed-in person, by its method and pattern. */
function writeRoutes(): { readonly method: string; readonly pattern: string }[] {
  const routes = app.routes
    .filter(
      ({ method, path }) =>
        WRITING.has(method) && path.startsWith('/api/') && !NO_SESSION.test(path),
    )
    .map(({ method, path }): [string, { method: string; pattern: string }] => [
      `${method} ${path}`,
      { method, pattern: path },
    ]);
  return [...new Map(routes).values()];
}

/** One of each record that hands something out of the tenant's estate, by its route group. */
async function sharedRecords(tenant: Tenant, estate: Estate): Promise<ReadonlyMap<string, string>> {
  const created = async <T>(path: string, json: unknown): Promise<T> =>
    await tenant.api<T>(path, { method: 'POST', json }, HTTP_STATUS.CREATED);
  const property = `/api/properties/${estate.property}`;
  const client = `/api/clients/${estate.client}`;
  const asked = { label: 'ISP portal', category: 'isp' };
  const link = { label: 'For the installer', expiresInDays: 1 };
  const { entry } = await created<{ entry: VaultEntry }>(`${client}/vault`, {
    ...asked,
    username: 'ops@service.example',
    password: PASSWORD,
    totpSeed: '',
    notes: '',
  });
  const [secret, request, share, pass] = [
    await created<{ link: SecretLink }>(`/api/vault/${entry.id}/secret-links`, link),
    await created<{ request: CredentialRequest }>(`${client}/credential-requests`, {
      ...asked,
      message: '',
    }),
    await created<{ share: ShareLink }>(`${property}/shares`, link),
    await created<{ guest: { id: string } }>(`${property}/guests`, {
      guestName: 'Ada',
      guestEmail: '',
      scopeNote: '',
      permissions: 'photos_notes',
      expiresInDays: 1,
    }),
  ];
  return new Map([
    ['vault', entry.id],
    ['secret-links', secret.link.id],
    ['credential-requests', request.request.id],
    ['shares', share.share.id],
    ['guest-passes', pass.guest.id],
  ]);
}

describe('the terms of service', () => {
  it('are asked of nobody where none are set', async () => {
    const tenant = await tenantOnPro();
    const plain = billingWorker();
    expect(await termsOf(plain, tenant.cookie)).toBeNull();
    expect(await writes(plain, tenant.cookie)).toBe(HTTP_STATUS.CREATED);
    expect(await statusOf(accept(plain, tenant.cookie, VERSION))).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await acceptances(tenant.cookie)).toEqual([]);
    const session = await jsonOf<SessionStatus>(plain.call('/api/auth/session'));
    expect(session.terms).toBeNull();
  });

  it('are never asked of the installation’s own organization', async () => {
    const organization = await organizationOf(worker, ownerCookie);
    expect(organization.id).toBe(DEFAULT_ORGANIZATION_ID);
    expect(organization.terms).toBeNull();
    expect(await writes(worker, ownerCookie)).toBe(HTTP_STATUS.CREATED);
    expect(await statusOf(accept(worker, ownerCookie, VERSION))).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('are linked on the session, signed in or out, for the pages before anyone has agreed', async () => {
    const signedOut = await jsonOf<SessionStatus>(worker.call('/api/auth/session'));
    expect(signedOut.terms).toEqual(LINKS);
    const signedIn = await jsonOf<SessionStatus>(as(worker, ownerCookie, '/api/auth/session'));
    expect(signedIn.terms).toEqual(LINKS);
  });

  it('refuse every write until they are accepted, naming why, whatever the route', async () => {
    // The guard that places a record comes first and answers 404 for one that
    // is not there, so each route is asked about a record of its own kind.
    const slug = `Terms${stripeToken()}`;
    const tenant = await createTenant(slug.toLowerCase(), PASSWORD, { tier: 'business' });
    const estate = await buildEstate(tenant.api, slug);
    const shared = await sharedRecords(tenant, estate);
    const concrete = (pattern: string): string[] => {
      const id = shared.get(SHARED_GROUP.exec(pattern)?.groups?.['group'] ?? '');
      return pathsOf(
        (id === undefined ? pattern : pattern.replace(':id', id)).replace(
          UNPLACED,
          crypto.randomUUID(),
        ),
        estate,
      );
    };
    const routes = writeRoutes().filter(
      ({ method, pattern }) =>
        !OPEN_WRITES.has(`${method} ${pattern}`) && !pattern.startsWith('/api/users/me'),
    );
    expect(routes.length).toBeGreaterThan(OPEN_WRITES.size);
    const passed: string[] = [];
    for (const { method, pattern } of routes) {
      for (const path of concrete(pattern)) {
        const response = await as(worker, tenant.cookie, path, method, {});
        const text = await response.text();
        if (
          response.status !== HTTP_STATUS.FORBIDDEN ||
          !text.includes(`"${API_ERROR.TERMS_REQUIRED}"`)
        ) {
          passed.push(`${method} ${path}: ${String(response.status)} ${text}`);
        }
      }
    }
    expect(passed).toEqual([]);
    const refused = await as(worker, tenant.cookie, '/api/clients', 'POST', { name: 'Harbor Co' });
    expect(await refused.text()).toContain('until an owner or admin agrees to the terms');
  });

  it('refuse no read, and nothing of a person’s own account', async () => {
    const tenant = await tenantOnPro();
    const read = ['/api/clients', '/api/overview', '/api/organization/export', '/api/users'];
    const answers = await Promise.all(
      read.map(async (path) => await statusOf(as(worker, tenant.cookie, path))),
    );
    expect(answers).toEqual(read.map(() => HTTP_STATUS.OK));
    const named = await as(worker, tenant.cookie, '/api/users/me', 'PATCH', {
      displayName: 'Dana Harbor',
    });
    expect(named.status).toBe(HTTP_STATUS.OK);
  });

  it('let whoever does not agree have the organization deleted, and think better of it', async () => {
    const tenant = await tenantOnPro();
    const { name } = await organizationOf(worker, tenant.cookie);
    const asked = await as(worker, tenant.cookie, '/api/organization/deletion', 'POST', {
      confirm: name,
    });
    expect(asked.status).toBe(HTTP_STATUS.OK);
    const canceled = await as(worker, tenant.cookie, '/api/organization/deletion', 'DELETE');
    expect(canceled.status).toBe(HTTP_STATUS.OK);
    expect(await termsOf(worker, tenant.cookie)).toMatchObject({ state: 'needed' });
  });

  it('do not hold back a client’s portal sign-in, whose terms they are not', async () => {
    const tenant = await tenantOnPro();
    const site = await createSite(tenant.api);
    const portal = await limitedTo(tenant, site.client, 'client');
    const asked = await as(worker, portal, `/api/clients/${site.client}/service-requests`, 'POST', {
      title: 'A new drop at the front desk',
    });
    expect(asked.status).toBe(HTTP_STATUS.CREATED);
  });

  it('are accepted once by an owner, on the record, and then hold nothing back', async () => {
    const tenant = await tenantOnPro();
    expect(await termsOf(worker, tenant.cookie)).toEqual({
      version: VERSION,
      ...LINKS,
      state: 'needed',
      acceptedVersion: null,
      acceptedAt: null,
    });
    const response = await accept(worker, tenant.cookie, VERSION);
    expect(response.status).toBe(HTTP_STATUS.OK);
    const { organization } = await response.json<{ organization: Organization }>();
    expect(organization.terms).toMatchObject({ state: 'accepted', acceptedVersion: VERSION });
    const { acceptedAt } = organization.terms ?? {};
    expect(acceptedAt).toMatch(/^\d{4}-\d\d-\d\dT/u);
    expect(await writes(worker, tenant.cookie)).toBe(HTTP_STATUS.CREATED);
    // Asked again, nothing is written and the first moment stands.
    const again = await jsonOf<{ organization: Organization }>(
      accept(worker, tenant.cookie, VERSION),
    );
    expect(again.organization.terms?.acceptedAt).toBe(acceptedAt);
    const rows = await acceptances(tenant.cookie);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: tenant.ownerId,
      detail: `terms of service and data processing agreement, version ${VERSION}`,
    });
    expect(rows[0]?.ip).not.toBe('');
  });

  it('are not a member’s to accept, nor an admin’s who is limited to one client; an admin’s they are', async () => {
    const tenant = await tenantOnPro();
    const site = await createSite(tenant.api);
    const member = await memberOf(tenant, 'user');
    const limited = await limitedTo(tenant, site.client, 'admin');
    const admin = await memberOf(tenant, 'admin');
    for (const cookie of [member, limited]) {
      const refused = await accept(worker, cookie, VERSION);
      expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
      expect(await errorCode(refused)).toBe(API_ERROR.FORBIDDEN);
    }
    expect(await termsOf(worker, member)).toMatchObject({ state: 'needed' });
    expect(await statusOf(accept(worker, admin, VERSION))).toBe(HTTP_STATUS.OK);
    expect(await writes(worker, member)).toBe(HTTP_STATUS.CREATED);
  });

  it('are accepted only in the version in force, not one a page left open still shows', async () => {
    const tenant = await tenantOnPro();
    const stale = await accept(later, tenant.cookie, VERSION);
    expect(stale.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await stale.text()).toContain('The terms have changed since this page was opened');
    expect(await termsOf(later, tenant.cookie)).toMatchObject({ state: 'needed' });
    expect(await acceptances(tenant.cookie)).toEqual([]);
    expect(await statusOf(accept(later, tenant.cookie, 'soon'))).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('once changed are told of and refuse nothing, and both versions stay on the record', async () => {
    const tenant = await tenantOnPro();
    await accept(worker, tenant.cookie, VERSION);
    expect(await termsOf(later, tenant.cookie)).toMatchObject({
      version: NEXT_VERSION,
      state: 'changed',
      acceptedVersion: VERSION,
    });
    expect(await writes(later, tenant.cookie)).toBe(HTTP_STATUS.CREATED);
    expect(await statusOf(accept(later, tenant.cookie, NEXT_VERSION))).toBe(HTTP_STATUS.OK);
    expect(await termsOf(later, tenant.cookie)).toMatchObject({
      state: 'accepted',
      acceptedVersion: NEXT_VERSION,
    });
    const versions = await acceptances(tenant.cookie);
    expect(versions.map((row) => row.detail.slice(-VERSION.length)).toSorted()).toEqual([
      VERSION,
      NEXT_VERSION,
    ]);
    // The setting put back to the older version asks nobody again.
    expect(await termsOf(worker, tenant.cookie)).toMatchObject({ state: 'accepted' });
  });

  it('accepted by one organization are accepted by no other', async () => {
    const [first, second] = [await tenantOnPro(), await tenantOnPro()];
    await accept(worker, first.cookie, VERSION);
    expect(await termsOf(worker, second.cookie)).toMatchObject({ state: 'needed' });
    expect(await writes(worker, second.cookie)).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await acceptances(second.cookie)).toEqual([]);
  });

  it('can be accepted by an organization that is read-only, which must agree before it pays', async () => {
    const tenant = await tenantOnPro();
    await memberOf(tenant, 'user');
    await setOrganizationColumns(tenant.organizationId, {
      trial_ends_at: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    expect(await organizationOf(worker, tenant.cookie)).toMatchObject({
      billing: { standing: 'trial_ended' },
    });
    expect(await statusOf(accept(worker, tenant.cookie, VERSION))).toBe(HTTP_STATUS.OK);
    const refused = await as(worker, tenant.cookie, '/api/clients', 'POST', { name: 'Harbor Co' });
    expect(await errorCode(refused)).toBe(API_ERROR.READ_ONLY);
  });

  it('are a person’s to accept, never an API token’s, whose writes wait for them too', async () => {
    const tenant = await tenantOnPro();
    const { secret } = await tenant.api<{ secret: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'terms', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const bearer = async (path: string, json: unknown) =>
      await worker.call(path, {
        method: 'POST',
        json,
        headers: { Authorization: `${BEARER_SCHEME} ${secret}` },
      });
    expect(await errorCode(await bearer(ACCEPT, { version: VERSION }))).toBe(
      API_ERROR.TOKEN_NOT_ALLOWED,
    );
    expect(await errorCode(await bearer('/api/clients', { name: 'Harbor Co' }))).toBe(
      API_ERROR.TERMS_REQUIRED,
    );
  });
});

describe('Checkout under terms of service', () => {
  it.each(['month', 'year'] as const)(
    'asks for agreement to them, and says the plan renews every %s until it is canceled',
    async (interval) => {
      const tenant = await tenantOnPro();
      await accept(worker, tenant.cookie, VERSION);
      const response = await as(
        worker,
        tenant.cookie,
        '/api/organization/billing/checkout',
        'POST',
        { tier: 'pro', interval },
      );
      expect(response.status).toBe(HTTP_STATUS.OK);
      const [sent] = await stripeRequests(tenant.organizationId);
      expect(sent?.form['consent_collection[terms_of_service]']).toBe('required');
      const message = sent?.form['custom_text[terms_of_service_acceptance][message]'] ?? '';
      expect(message).toContain(`[Terms of service](${LINKS.termsUrl})`);
      expect(message).toContain(`[Data processing agreement](${LINKS.dpaUrl})`);
      expect(message).toContain(`renews automatically every ${interval} at the price shown`);
      expect(message).toContain('until it is canceled');
      expect(message).toContain('Settings, Billing');
    },
  );

  it('is refused until the organization has agreed to them', async () => {
    const tenant = await tenantOnPro();
    const refused = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    expect(await errorCode(refused)).toBe(API_ERROR.TERMS_REQUIRED);
    expect(await stripeRequests(tenant.organizationId)).toEqual([]);
  });

  it('asks for no agreement where the installation has no terms', async () => {
    const tenant = await tenantOnPro();
    await as(billingWorker(), tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    const [sent] = await stripeRequests(tenant.organizationId);
    expect(sent?.path).toBe('/v1/checkout/sessions');
    const asked = Object.keys(sent?.form ?? {}).filter((key) => /consent|custom_text/u.test(key));
    expect(asked).toEqual([]);
  });
});
