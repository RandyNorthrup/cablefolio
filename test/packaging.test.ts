// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  BYTES_PER_GIBIBYTE,
  HTTP_STATUS,
  SECONDS_PER_DAY,
  SESSION_COOKIE_NAME,
  TRIAL_SECONDS,
} from '../shared/constants.ts';
import { planMatrix } from '../shared/plan-matrix.ts';
import { getOrganization } from '../worker/db/organizations.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { loadConfig } from '../worker/env.ts';
import { scheduledFor } from '../worker/index.ts';
import {
  as,
  billingWorker,
  deliver,
  organizationOf,
  stripeEvent,
  subscribedTenant,
  subscriptionObject,
} from './billing/worker.ts';
import { TEST_STRIPE } from './fixtures.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import {
  cookieFrom,
  freshAddress,
  freshStart,
  identityWorker,
  type IdentityWorker,
  linkIn,
  tokenIn,
} from './identity.ts';
import { jpegHeader } from './images.ts';
import { addProperty, createSite, photoForm, type Site } from './site.ts';
import { createTenant, setOrganizationColumns, type Tenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Organization, PlanCatalog } from '../shared/schemas/organization.ts';
import type { RecycleBinEntry } from '../shared/schemas/recycle-bin.ts';
import type { User } from '../shared/schemas/user.ts';

// The paid service's packaging, through the real Worker with the matrix
// wrangler.jsonc ships:
//   - the Free plan: chosen at sign-up; one staff seat, three properties
//     (refused 402 naming the plan, at creation and at restore), one live
//     share link, 2 GB flat; spreadsheet imports but no competitor's; its
//     reports and share links say "Made with" the deployment's name;
//   - an ended trial falls to the Free plan when it fits the Free plan's
//     seats, at once on the next read, and stays read-only when it does not;
//   - the trial's one extension, before subscribing, audited;
//   - storage pooled per staff seat on the paid tiers;
//   - competitor imports on every paid tier;
//   - the plans and policies Billing shows, from the one configuration;
//   - the subscriber number the price lock keeps.

const PASSWORD = 'packaging-phrase-2026-long';
const PHOTO_EDGE = 32;
/** The three properties the Free plan holds (wrangler.jsonc PLAN_TIERS.free.maxProperties). */
const FREE_PROPERTIES = 3;
const TRIAL_EXTENSION_DAYS = 30;

let identity: IdentityWorker;

beforeAll(async () => {
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
  identity = billingWorker();
});

beforeEach(async () => {
  await freshStart(identity);
});

function token(): string {
  return crypto.randomUUID().slice(0, 8);
}

interface Refusal {
  readonly error: string;
  readonly message: string;
  readonly tier?: string | null;
  readonly limit?: number;
}

async function organizationIn(api: ApiClient): Promise<Organization> {
  const { organization } = await api<{ organization: Organization }>('/api/organization');
  return organization;
}

async function addStaff(tenant: Tenant): Promise<User> {
  const { user } = await tenant.api<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: `staff-${token()}`,
        email: '',
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return user;
}

async function auditOf(api: ApiClient, action: string): Promise<AuditEvent[]> {
  const { events } = await api<{ events: AuditEvent[] }>(`/api/audit?action=${action}`);
  return events;
}

describe('choosing the Free plan at sign-up', () => {
  it('makes the organization on the Free plan, with no trial', async () => {
    const email = freshAddress('free');
    const asked = await identity.call('/api/auth/signup', {
      method: 'POST',
      json: { email, password: PASSWORD, organizationName: 'Free Co', plan: 'free' },
    });
    expect(asked.status).toBe(HTTP_STATUS.NO_CONTENT);
    const opened = await identity.call('/api/auth/verify', {
      method: 'POST',
      json: { token: tokenIn(linkIn(identity.mails[0])) },
    });
    expect(opened.status).toBe(HTTP_STATUS.OK);
    const signedIn = await call('/api/auth/login', {
      method: 'POST',
      json: { username: email, password: PASSWORD },
    });
    const person = apiClient(cookieFrom(signedIn, SESSION_COOKIE_NAME) ?? '');
    const organization = await organizationIn(person);
    expect(organization).toMatchObject({
      tier: 'free',
      trialEndsAt: null,
      seats: { used: 1, cap: 1, max: 1, field: { used: 0, cap: 0 } },
      madeWithFooter: true,
      limits: {
        storageBytes: 2 * BYTES_PER_GIBIBYTE,
        properties: { used: 0, cap: FREE_PROPERTIES },
        shareLinks: { used: 0, cap: 1 },
      },
      billing: { standing: 'free', trialExtendsTo: null },
    });
    const completed = await auditOf(person, 'signup_completed');
    expect(completed[0]?.detail).toBe('Free Co, on the Free plan');
  });

  it('keeps the trial for a sign-up that chose nothing', async () => {
    const email = freshAddress('trial');
    await identity.call('/api/auth/signup', {
      method: 'POST',
      json: { email, password: PASSWORD, organizationName: 'Trial Co' },
    });
    await identity.call('/api/auth/verify', {
      method: 'POST',
      json: { token: tokenIn(linkIn(identity.mails[0])) },
    });
    const signedIn = await call('/api/auth/login', {
      method: 'POST',
      json: { username: email, password: PASSWORD },
    });
    const organization = await organizationIn(
      apiClient(cookieFrom(signedIn, SESSION_COOKIE_NAME) ?? ''),
    );
    expect(organization.tier).toBe('pro');
    expect(organization.trialEndsAt).not.toBeNull();
  });
});

describe('the Free plan’s caps', () => {
  let free: Tenant;
  let site: Site;

  beforeAll(async () => {
    free = await createTenant(`free-${token()}`, PASSWORD, { tier: 'free' });
    site = await createSite(free.api, { client: 'Free client' });
  });

  it('holds three properties, refusing the fourth with 402 naming the plan, and a restore past it', async () => {
    await addProperty(free.api, site.client, 'Second');
    const third = await addProperty(free.api, site.client, 'Third');
    const fourth = await call(`/api/clients/${site.client}/properties`, {
      method: 'POST',
      cookie: free.cookie,
      json: {
        name: 'Fourth',
        addressLine1: '',
        addressLine2: '',
        city: '',
        region: '',
        postalCode: '',
      },
    });
    expect(fourth.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await fourth.json<Refusal>();
    expect(refusal).toMatchObject({ error: API_ERROR.PROPERTY_LIMIT, limit: FREE_PROPERTIES });
    expect(refusal.message).toMatch(
      /^The Free plan holds 3 properties, and every one is in use\. Subscribe to a paid plan/u,
    );
    // Deleting one makes room; restoring it once the room is taken again is refused the same way.
    await free.api(`/api/properties/${third.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await addProperty(free.api, site.client, 'Replacement');
    const { entries } = await free.api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    const entry = entries.find((candidate) => candidate.nodeId === third.id);
    const restore = await call(`/api/recycle-bin/${entry?.id ?? ''}/restore`, {
      method: 'POST',
      cookie: free.cookie,
    });
    expect(restore.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const restoreRefusal = await restore.json<Refusal>();
    expect(restoreRefusal.error).toBe(API_ERROR.PROPERTY_LIMIT);
    const held = await organizationIn(free.api);
    expect(held.limits.properties).toEqual({
      used: FREE_PROPERTIES,
      cap: FREE_PROPERTIES,
    });
  });

  it('keeps one live share link, freeing its place when it is revoked', async () => {
    const make = async (): Promise<Response> =>
      await call(`/api/properties/${site.property}/shares`, {
        method: 'POST',
        cookie: free.cookie,
        json: { label: 'Owner', expiresInDays: 7 },
      });
    const first = await make();
    expect(first.status).toBe(HTTP_STATUS.CREATED);
    const { share, url } = await first.json<{ share: { id: string }; url: string }>();
    const second = await make();
    expect(second.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await second.json<Refusal>();
    expect(refusal).toMatchObject({ error: API_ERROR.SHARE_LINK_LIMIT, limit: 1 });
    expect(refusal.message).toMatch(
      /^The Free plan keeps 1 live share link at a time, and every one is in use\./u,
    );
    // The shared page carries the Free plan's footer.
    const page = await call(new URL(url).pathname);
    expect(await page.text()).toContain(`Made with ${env.APP_NAME}.`);
    await free.api(`/api/shares/${share.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const again = await make();
    expect(again.status).toBe(HTTP_STATUS.CREATED);
  });

  it('has one staff seat, refused with the way to subscribe', async () => {
    const response = await call('/api/users', {
      method: 'POST',
      cookie: free.cookie,
      json: {
        username: `second-${token()}`,
        email: '',
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    });
    expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await response.json<Refusal>();
    expect(refusal.error).toBe(API_ERROR.SEAT_LIMIT);
    expect(refusal.message).toContain('The Free plan has 1 staff seat');
    expect(refusal.message).toContain('or subscribe in Settings → Billing');
  });

  it('stores 2 GB in all, flat, and refuses an upload past it', async () => {
    await env.DB.prepare(
      `INSERT INTO photos (id, node_type, node_id, client_id, r2_key, thumb_key, content_type, size_bytes, width, height, created_at)
       VALUES (?1, 'client', ?2, ?2, ?3, ?3, 'image/jpeg', ?4, 1, 1, ?5)`,
    )
      .bind(
        crypto.randomUUID(),
        site.client,
        `orgs/${free.organizationId}/big`,
        2 * BYTES_PER_GIBIBYTE,
        isoAt(nowSeconds()),
      )
      .run();
    const upload = await call(`/api/clients/${site.client}/photos`, {
      method: 'POST',
      cookie: free.cookie,
      body: photoForm(jpegHeader(PHOTO_EDGE, PHOTO_EDGE), jpegHeader(PHOTO_EDGE, PHOTO_EDGE)),
    });
    expect(upload.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const uploadRefusal = await upload.json<Refusal>();
    expect(uploadRefusal.error).toBe(API_ERROR.STORAGE_LIMIT);
  });

  it('ends its reports “Made with” the deployment’s name, as no paid plan’s do', async () => {
    const report = await call(`/api/properties/${site.property}/report`, { cookie: free.cookie });
    expect(report.status).toBe(HTTP_STATUS.OK);
    expect(await report.text()).toContain(
      `<span class="made-with">Made with ${env.APP_NAME}.</span>`,
    );
    const pro = await createTenant(`pro-${token()}`, PASSWORD, { tier: 'pro' });
    const proSite = await createSite(pro.api);
    const proReport = await call(`/api/properties/${proSite.property}/report`, {
      cookie: pro.cookie,
    });
    expect(await proReport.text()).not.toContain('Made with');
  });
});

describe('importing from another documentation product', () => {
  const ROW = {
    type: 'other',
    name: 'Imported',
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    firmware: '',
    ssid: '',
    details: {},
    extras: [],
  };

  async function importAs(tenant: Tenant, room: string, source: string): Promise<Response> {
    return await call(`/api/rooms/${room}/import`, {
      method: 'POST',
      cookie: tenant.cookie,
      json: { source, rows: [ROW] },
    });
  }

  it('keeps IT Glue and Hudu for the paid plans, and spreadsheets and tools for every plan', async () => {
    const free = await createTenant(`imp-f-${token()}`, PASSWORD, { tier: 'free' });
    const freeSite = await createSite(free.api);
    for (const source of ['itglue', 'hudu']) {
      const refused = await importAs(free, freeSite.room, source);
      expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
      expect(await refused.json<Refusal>()).toMatchObject({
        error: API_ERROR.TIER_REQUIRED,
        tier: 'starter',
      });
    }
    for (const source of ['generic', 'fing', 'meraki']) {
      const imported = await importAs(free, freeSite.room, source);
      expect(imported.status).toBe(HTTP_STATUS.OK);
    }
    const starter = await createTenant(`imp-s-${token()}`, PASSWORD, { tier: 'starter' });
    const starterSite = await createSite(starter.api);
    const fromHudu = await importAs(starter, starterSite.room, 'hudu');
    expect(fromHudu.status).toBe(HTTP_STATUS.OK);
  });
});

describe('an ended trial', () => {
  it('falls to the Free plan the next time it is read, when it fits the Free plan’s seats', async () => {
    const tenant = await createTenant(`fall-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    const organization = await organizationIn(tenant.api);
    expect(organization).toMatchObject({ tier: 'free', billing: { standing: 'free' } });
    const fell = await auditOf(tenant.api, 'plan_fell_to_free');
    expect(fell).toHaveLength(1);
    expect(fell[0]?.actorUsername).toBe(env.APP_NAME);
    // It works, within the Free plan's caps.
    await tenant.api(
      '/api/clients',
      { method: 'POST', json: { name: 'After the trial' } },
      HTTP_STATUS.CREATED,
    );
    // Reading again changes nothing more.
    await organizationIn(tenant.api);
    expect(await auditOf(tenant.api, 'plan_fell_to_free')).toHaveLength(1);
  });

  it('stays read-only with more people than the Free plan has seats, until they are removed', async () => {
    const tenant = await createTenant(`over-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const second = await addStaff(tenant);
    await setOrganizationColumns(tenant.organizationId, {
      trial_ends_at: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    expect(await organizationIn(tenant.api)).toMatchObject({
      tier: 'pro',
      billing: { standing: 'trial_ended' },
    });
    const refused = await call('/api/clients', {
      method: 'POST',
      cookie: tenant.cookie,
      json: { name: 'Refused' },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const readOnly = await refused.json<Refusal>();
    expect(readOnly.message).toContain(
      'or until an owner or admin removes people down to that, when it moves to the Free plan',
    );
    // Removing a member is open to a read-only organization, and is the way
    // down.
    await tenant.api(`/api/users/${second.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await organizationIn(tenant.api)).toMatchObject({
      tier: 'free',
      billing: { standing: 'free' },
    });
  });

  it('falls to the Free plan on the cron for an organization nobody looks at', async () => {
    const tenant = await createTenant(`cron-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    await scheduledFor(env, tenant.organizationId, nowSeconds());
    const settled = await getOrganization(env.DB, tenant.organizationId);
    expect(settled?.tier).toBe('free');
  });

  it('never falls while a subscription exists, or once one was canceled', async () => {
    const tenant = await createTenant(`kept-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    await setOrganizationColumns(tenant.organizationId, {
      subscription_status: 'canceled',
      stripe_subscription_id: `sub_${token()}`,
      subscription_ended_at: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    expect(await organizationIn(tenant.api)).toMatchObject({
      tier: 'pro',
      billing: { standing: 'cancelled' },
    });
  });
});

describe('the trial’s one extension', () => {
  it('extends a running trial once to thirty days from sign-up, audited, and refuses a second', async () => {
    const tenant = await createTenant(`ext-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const before = await organizationIn(tenant.api);
    const record = await getOrganization(env.DB, tenant.organizationId);
    const created = record?.createdAt ?? '';
    const expected = isoAt(
      Math.floor(Date.parse(created) / 1000) + TRIAL_EXTENSION_DAYS * SECONDS_PER_DAY,
    );
    expect(before.billing.trialExtendsTo).toBe(expected);
    const { organization } = await tenant.api<{ organization: Organization }>(
      '/api/organization/billing/trial-extension',
      { method: 'POST' },
    );
    expect(organization.trialEndsAt).toBe(expected);
    expect(organization.billing.trialExtendsTo).toBeNull();
    const [extended] = await auditOf(tenant.api, 'trial_extended');
    expect(extended?.detail).toBe(`to ${expected.slice(0, 10)}, 30 days from sign-up`);
    const again = await call('/api/organization/billing/trial-extension', {
      method: 'POST',
      cookie: tenant.cookie,
    });
    expect(again.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await again.text()).toContain('extended already');
  });

  it('brings back an organization that fell to the Free plan within thirty days of sign-up', async () => {
    const tenant = await createTenant(`back-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() - 60),
    });
    const fallen = await organizationIn(tenant.api);
    expect(fallen.tier).toBe('free');
    const { organization } = await tenant.api<{ organization: Organization }>(
      '/api/organization/billing/trial-extension',
      { method: 'POST' },
    );
    expect(organization).toMatchObject({ tier: 'pro', billing: { standing: 'trial' } });
  });

  it('is not offered to an organization that never had a trial, or that has subscribed, or to a user', async () => {
    const free = await createTenant(`nx-${token()}`, PASSWORD, { tier: 'free' });
    const freeView = await organizationIn(free.api);
    expect(freeView.billing.trialExtendsTo).toBeNull();
    const refusedFree = await call('/api/organization/billing/trial-extension', {
      method: 'POST',
      cookie: free.cookie,
    });
    expect(refusedFree.status).toBe(HTTP_STATUS.CONFLICT);
    const worker = billingWorker();
    const { tenant: paid } = await subscribedTenant(worker, PASSWORD, {
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const paidView = await organizationOf(worker, paid.cookie);
    expect(paidView.billing.trialExtendsTo).toBeNull();
    const refusedPaid = await as(
      worker,
      paid.cookie,
      '/api/organization/billing/trial-extension',
      'POST',
    );
    expect(refusedPaid.status).toBe(HTTP_STATUS.CONFLICT);
    const running = await createTenant(`nu-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const user = await addStaff(running);
    const userCookie = await signInAs(user.username, PASSWORD);
    const byUser = await call('/api/organization/billing/trial-extension', {
      method: 'POST',
      cookie: userCookie,
    });
    expect(byUser.status).toBe(HTTP_STATUS.FORBIDDEN);
  });
});

describe('pooled storage on the paid plans', () => {
  it('gives each staff seat the organization may fill its tier’s gigabytes, pooled', async () => {
    const pro = await createTenant(`pool-${token()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    // A Pro trial may fill five staff seats: 50 GB each, held as one pool.
    const onTrial = await organizationIn(pro.api);
    expect(onTrial.limits.storageBytes).toBe(5 * 50 * BYTES_PER_GIBIBYTE);
    // A paid plan has no cap on staff seats: a subscription pools for each seat it pays for.
    const worker = billingWorker();
    const { tenant } = await subscribedTenant(worker, PASSWORD, {
      tier: 'business',
      price: TEST_STRIPE.prices.business.month,
      quantity: 7,
    });
    const paid = await organizationOf(worker, tenant.cookie);
    expect(paid.limits.storageBytes).toBe(7 * 150 * BYTES_PER_GIBIBYTE);
    // A paid plan the operator set, with no subscription, pools for each staff seat in use.
    await setOrganizationColumns(pro.organizationId, {
      plan_tier: 'business',
      trial_ends_at: null,
    });
    const onBusiness = await organizationIn(pro.api);
    expect(onBusiness.limits.storageBytes).toBe(150 * BYTES_PER_GIBIBYTE);
    await addStaff(pro);
    const grown = await organizationIn(pro.api);
    expect(grown.limits.storageBytes).toBe(2 * 150 * BYTES_PER_GIBIBYTE);
  });
});

describe('the plans and policies Billing shows', () => {
  it('answers every plan and the policies from the configuration, to a manager only', async () => {
    const tenant = await createTenant(`cat-${token()}`, PASSWORD, { tier: 'pro' });
    const catalog = await tenant.api<PlanCatalog>('/api/organization/billing/plans');
    const config = loadConfig(env);
    if (config.tiers === null) {
      throw new Error('wrangler.jsonc configures the tiers');
    }
    expect(catalog.plans).toEqual(planMatrix(config.tiers));
    expect(catalog.policy).toEqual(config.policy);
    const user = await addStaff(tenant);
    const byUser = await call('/api/organization/billing/plans', {
      cookie: await signInAs(user.username, PASSWORD),
    });
    expect(byUser.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('states the policies the server is configured with, not fixed ones', async () => {
    const policy = {
      ...loadConfig(env).policy,
      moneyBackDays: 45,
      migrationHelp: { minSeats: 8, hoursCap: 6 },
      supportEmail: 'help@northwind.example',
    };
    const configured = identityWorker({ PLAN_POLICY: JSON.stringify(policy) });
    const tenant = await createTenant(`pol-${token()}`, PASSWORD, { tier: 'pro' });
    const response = await configured.call('/api/organization/billing/plans', {
      cookies: { [SESSION_COOKIE_NAME]: tenant.cookie },
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const stated = await response.json<PlanCatalog>();
    expect(stated.policy).toEqual(policy);
  });
});

describe('the subscriber number the price lock keeps', () => {
  it('numbers an organization the first time its subscription is paid up, and never again', async () => {
    const worker = billingWorker();
    const { tenant: first } = await subscribedTenant(worker, PASSWORD, { status: 'active' });
    const { tenant: second } = await subscribedTenant(worker, PASSWORD, { status: 'active' });
    const firstView = await organizationOf(worker, first.cookie);
    const secondView = await organizationOf(worker, second.cookie);
    const firstNumber = firstView.billing.subscriberNumber;
    const secondNumber = secondView.billing.subscriberNumber;
    expect(firstNumber).not.toBeNull();
    expect(secondNumber).toBe((firstNumber ?? 0) + 1);
    // Within the founding organizations here, so the page says the price is
    // kept.
    expect(firstView.billing.founding).toBe(
      (firstNumber ?? 0) <= (loadConfig(env).policy?.foundingOrganizations ?? 0),
    );
    // On Stripe's trial nothing is paid yet, so no number is given.
    const { tenant: trialing } = await subscribedTenant(worker, PASSWORD, {
      status: 'trialing',
      trialEnd: nowSeconds() + 3 * SECONDS_PER_DAY,
    });
    const trialingView = await organizationOf(worker, trialing.cookie);
    expect(trialingView.billing).toMatchObject({
      subscriberNumber: null,
      founding: false,
    });
  });

  it('says nothing of a founding price once the subscription has ended', async () => {
    const worker = billingWorker();
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      status: 'active',
    });
    const { billing: subscribed } = await organizationOf(worker, tenant.cookie);
    expect(subscribed.founding).toBe(true);
    const ended = nowSeconds();
    await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.deleted',
        created: ended + 5,
        object: subscriptionObject({
          id: subscriptionId,
          customer,
          status: 'canceled',
          periodEnd: ended,
          endedAt: ended,
        }),
      }),
    );
    const { billing: after } = await organizationOf(worker, tenant.cookie);
    expect(after).toMatchObject({
      standing: 'cancelled',
      subscriberNumber: subscribed.subscriberNumber,
      founding: false,
    });
  });
});
