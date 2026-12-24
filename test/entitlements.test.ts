// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  BYTES_PER_GIBIBYTE,
  HTTP_STATUS,
  RECYCLE_BIN_RETENTION_DAYS,
  SECONDS_PER_DAY,
} from '../shared/constants.ts';
import {
  type Organization,
  PLAN_FEATURES,
  PLAN_TIER_LABELS,
  type PlanTier,
} from '../shared/schemas/organization.ts';
import { customFieldsFixture } from '../shared/test-fixtures.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { apiClient, call, login, signInAs } from './helpers.ts';
import {
  freshAddress,
  freshStart,
  identityWorker,
  type IdentityWorker,
  statusOf,
} from './identity.ts';
import { jpegHeader } from './images.ts';
import { addRoom, createSite, photoForm, type Site } from './site.ts';
import { createTenant, setOrganizationColumns, type Tenant } from './tenancy.ts';
import { RECEIVER_ORIGIN } from './webhooks/fake-receiver.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { RecycleBinEntry } from '../shared/schemas/recycle-bin.ts';

// What a tier allows, enforced on the Worker, and an organization whose
// subscription lapsed, through the real Worker:
//   - every feature a tier lacks answers 402 `tier_required`
//     naming the tier that has it, from the one guard (worker/http/plan.ts),
//     and opens on a tier that has it; closing what was made stays open;
//   - a token and a client's portal sign-in are features too;
//   - an upload past the storage the tier gives its seats is refused, and a
//     tier's recycle bin keeps a deletion as long as the tier says;
//   - the installation's own organization keeps every feature, unchanged;
//   - past due, everything works through the grace period; after it, and
//     once a trial ends unsubscribed or a subscription is canceled, writes
//     answer 402 `read_only` while reads, exports, the portal, a person's own
//     account, and paying still work, and nothing is deleted.

const PASSWORD = 'entitlement-phrase-2026-x';
const PHOTO_EDGE = 64;
/** Past Starter's ten gigabytes for its one staff seat in use, though not twice past it. */
const OVER_STARTER_GIB = 11;

let ownerCookie = '';
let identity: IdentityWorker;

beforeAll(async () => {
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  ownerCookie = await login();
  identity = identityWorker();
});

beforeEach(async () => {
  await freshStart(identity);
});

function token(): string {
  return crypto.randomUUID().slice(0, 8);
}

/** Move an organization to another tier, as a subscription's change would. */
async function setTier(organizationId: string, tier: PlanTier): Promise<void> {
  await env.DB.prepare('UPDATE organizations SET plan_tier = ?2 WHERE id = ?1')
    .bind(organizationId, tier)
    .run();
}

interface Refusal {
  readonly error: string;
  readonly message: string;
  readonly tier?: string | null;
  readonly feature?: string;
}

async function send(cookie: string, method: string, path: string): Promise<Response> {
  return await call(path, { method, cookie, ...(method === 'GET' ? {} : { json: {} }) });
}

/** A Pro organization with a site, a webhook, a custom type, and its templates. */
interface Equipped {
  readonly tenant: Tenant;
  readonly site: Site;
  readonly webhook: string;
  readonly customType: string;
  readonly template: string;
}

async function equipped(tier: PlanTier): Promise<Equipped> {
  const tenant = await createTenant(`ent-${token()}`, PASSWORD, { tier: 'pro' });
  const site = await createSite(tenant.api);
  const { webhook } = await tenant.api<{ webhook: { id: string } }>(
    '/api/webhooks',
    { method: 'POST', json: { url: `${RECEIVER_ORIGIN}/ok/ent-${token()}`, events: ['change'] } },
    HTTP_STATUS.CREATED,
  );
  const { customType } = await tenant.api<{ customType: { id: string } }>(
    '/api/custom-types',
    {
      method: 'POST',
      json: { name: `Ent ${token()}`, target: 'record', fields: customFieldsFixture() },
    },
    HTTP_STATUS.CREATED,
  );
  const { templates } = await tenant.api<{ templates: { id: string }[] }>(
    '/api/checklist-templates',
  );
  await setTier(tenant.organizationId, tier);
  return {
    tenant,
    site,
    webhook: webhook.id,
    customType: customType.id,
    template: templates[0]?.id ?? '',
  };
}

/** Every feature route, with the tier that first has it. */
function featureRoutes(made: Equipped): readonly (readonly [string, string, PlanTier])[] {
  const { site, tenant } = made;
  return [
    ['POST', `/api/items/${site.item}/secret-links`, 'pro'],
    ['POST', `/api/clients/${site.client}/credential-requests`, 'pro'],
    ['POST', '/api/users/me/tokens', 'pro'],
    ['POST', '/api/webhooks', 'pro'],
    ['PATCH', `/api/webhooks/${made.webhook}`, 'pro'],
    ['POST', `/api/webhooks/${made.webhook}/test`, 'pro'],
    ['POST', `/api/webhooks/${made.webhook}/secret`, 'pro'],
    ['PUT', '/api/report-settings', 'pro'],
    ['PUT', '/api/report-settings/logo', 'pro'],
    ['POST', '/api/custom-types', 'pro'],
    ['PATCH', `/api/custom-types/${made.customType}`, 'pro'],
    ['POST', '/api/checklist-templates', 'pro'],
    ['PATCH', `/api/checklist-templates/${made.template}`, 'pro'],
    ['GET', '/api/audit/export.csv', 'business'],
    ['GET', `/api/users/${tenant.ownerId}/exposure`, 'business'],
    ['GET', `/api/users/${tenant.ownerId}/exposure.csv`, 'business'],
  ];
}

/** The feature routes first had by a tier `include` picks that answer 402 to `made`. */
async function refused(made: Equipped, include: (tier: PlanTier) => boolean): Promise<string[]> {
  const answered: string[] = [];
  for (const [method, path, tier] of featureRoutes(made)) {
    if (!include(tier)) {
      continue;
    }
    const response = await send(made.tenant.cookie, method, path);
    if (response.status === HTTP_STATUS.PAYMENT_REQUIRED) {
      answered.push(`${method} ${path}: ${tier}`);
    }
  }
  return answered;
}

/** A photo upload's body: a small JPEG and its thumbnail. */
function smallPhoto(): FormData {
  return photoForm(jpegHeader(PHOTO_EDGE, PHOTO_EDGE), jpegHeader(PHOTO_EDGE, PHOTO_EDGE));
}

/** A client's portal sign-in to `clientId`, made by the tenant's owner; its session cookie. */
async function portalSignIn(tenant: Tenant, clientId: string): Promise<string> {
  const username = `portal-${token()}`;
  await tenant.api(
    '/api/users',
    {
      method: 'POST',
      json: {
        username,
        email: '',
        role: 'client',
        password: PASSWORD,
        mustChangePassword: false,
        clientScope: clientId,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return await signInAs(username, PASSWORD);
}

/** A Pro organization with a site and a client's portal sign-in to it. */
async function lapsing(): Promise<{ tenant: Tenant; site: Site; portalCookie: string }> {
  const tenant = await createTenant(`lapse-${token()}`, PASSWORD, { tier: 'pro' });
  const site = await createSite(tenant.api);
  return { tenant, site, portalCookie: await portalSignIn(tenant, site.client) };
}

describe('what a tier includes', () => {
  it('refuses every feature a tier lacks with 402 naming the tier that has it', async () => {
    const made = await equipped('starter');
    const wrong: string[] = [];
    for (const [method, path, tier] of featureRoutes(made)) {
      const response = await send(made.tenant.cookie, method, path);
      // A route the guard let through may answer a file, not a refusal.
      const text = await response.text();
      const body: Partial<Refusal> = text.startsWith('{') ? (JSON.parse(text) as Refusal) : {};
      if (
        response.status !== HTTP_STATUS.PAYMENT_REQUIRED ||
        body.error !== API_ERROR.TIER_REQUIRED ||
        body.tier !== tier ||
        !(body.message ?? '').includes(`comes with the ${PLAN_TIER_LABELS[tier]} plan`)
      ) {
        wrong.push(`${method} ${path}: ${String(response.status)} ${JSON.stringify(body)}`);
      }
    }
    expect(wrong).toEqual([]);
    // What was made stays to be seen and closed.
    expect(await statusOf(send(made.tenant.cookie, 'GET', '/api/webhooks'))).toBe(HTTP_STATUS.OK);
    const removed = await send(made.tenant.cookie, 'DELETE', `/api/webhooks/${made.webhook}`);
    expect(removed.status).toBe(HTTP_STATUS.NO_CONTENT);
  });

  it('opens each feature on the tier that has it', async () => {
    const pro = await equipped('pro');
    const business = await equipped('business');
    expect(await refused(pro, (tier) => tier === 'pro')).toEqual([]);
    expect(await refused(pro, (tier) => tier === 'business')).toHaveLength(3);
    expect(await refused(business, () => true)).toEqual([]);
  });

  it('keeps every feature, and no cap, for the installation’s own organization', async () => {
    const owner = apiClient(ownerCookie);
    const { organization } = await owner<{ organization: Organization }>('/api/organization');
    expect(organization.features).toEqual([...PLAN_FEATURES]);
    expect(organization.limits).toMatchObject({
      storageBytes: null,
      recycleBinDays: RECYCLE_BIN_RETENTION_DAYS,
    });
    expect(organization.seats).toMatchObject({ cap: null, max: null });
    expect(organization.billing.standing).toBe('unbilled');
    const exported = await call('/api/audit/export.csv', { cookie: ownerCookie });
    expect(exported.status).toBe(HTTP_STATUS.OK);
  });

  it('holds a token and a client’s portal sign-in to their features', async () => {
    const tenant = await createTenant(`ent-${token()}`, PASSWORD, { tier: 'pro' });
    const site = await createSite(tenant.api);
    const { secret } = await tenant.api<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'script', scope: 'read' } },
      HTTP_STATUS.CREATED,
    );
    const portalCookie = await portalSignIn(tenant, site.client);
    expect(await statusOf(call('/api/clients', { bearer: secret }))).toBe(HTTP_STATUS.OK);
    await setTier(tenant.organizationId, 'starter');
    const viaToken = await call('/api/clients', { bearer: secret });
    expect(viaToken.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await viaToken.json()).toMatchObject({ feature: 'api_tokens', tier: 'pro' });
    const viaPortal = await call(`/api/clients/${site.client}`, { cookie: portalCookie });
    expect(viaPortal.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await viaPortal.json()).toMatchObject({ feature: 'client_portal' });
    // The person's own account is still theirs.
    expect(await statusOf(call('/api/users/me', { cookie: portalCookie }))).toBe(HTTP_STATUS.OK);
    // A portal sign-in is not made on a tier without the portal, by a manager or an invitation.
    const made = await call('/api/users', {
      method: 'POST',
      cookie: tenant.cookie,
      json: {
        username: `portal-${token()}`,
        email: '',
        role: 'client',
        password: PASSWORD,
        mustChangePassword: false,
        clientScope: site.client,
      },
    });
    expect(made.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const invited = await identity.call('/api/invitations', {
      method: 'POST',
      json: { email: freshAddress('portal'), role: 'client', clientScope: site.client },
      cookies: { pm_session: tenant.cookie },
    });
    expect(invited.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await invited.json()).toMatchObject({ feature: 'client_portal' });
  });

  it('refuses an upload past the storage the tier gives its seats', async () => {
    const tenant = await createTenant(`ent-${token()}`, PASSWORD, { tier: 'starter' });
    const site = await createSite(tenant.api);
    // Eleven gigabytes already kept, past Starter's ten a seat, pooled: a paid plan the
    // operator set, with no subscription, pools for each staff seat in use, the owner's one.
    await env.DB.prepare(
      `INSERT INTO photos (id, node_type, node_id, client_id, r2_key, thumb_key, content_type, size_bytes, width, height, created_at)
       VALUES (?1, 'client', ?2, ?2, ?3, ?3, 'image/jpeg', ?4, 1, 1, ?5)`,
    )
      .bind(
        crypto.randomUUID(),
        site.client,
        `orgs/${tenant.organizationId}/big`,
        OVER_STARTER_GIB * BYTES_PER_GIBIBYTE,
        isoAt(nowSeconds()),
      )
      .run();
    const { organization } = await tenant.api<{ organization: Organization }>('/api/organization');
    expect(organization.limits).toMatchObject({
      storageBytes: 10 * BYTES_PER_GIBIBYTE,
      storageUsedBytes: OVER_STARTER_GIB * BYTES_PER_GIBIBYTE,
    });
    const refusedUpload = await call(`/api/clients/${site.client}/photos`, {
      method: 'POST',
      cookie: tenant.cookie,
      body: smallPhoto(),
    });
    expect(refusedUpload.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await refusedUpload.json()).toMatchObject({ error: API_ERROR.STORAGE_LIMIT });
    // Business gives a hundred and fifty gigabytes a seat: the same upload goes in.
    await setTier(tenant.organizationId, 'business');
    const kept = await call(`/api/clients/${site.client}/photos`, {
      method: 'POST',
      cookie: tenant.cookie,
      body: smallPhoto(),
    });
    expect(kept.status).toBe(HTTP_STATUS.CREATED);
  });

  it('keeps a deletion in the recycle bin as long as the tier says', async () => {
    const kept: Record<string, readonly RecycleBinEntry[]> = {};
    for (const tier of ['pro', 'business'] as const) {
      const tenant = await createTenant(`bin-${token()}`, PASSWORD, { tier });
      const site = await createSite(tenant.api);
      const room = await addRoom(tenant.api, site.property, 'Gone room');
      await tenant.api(`/api/rooms/${room.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
      // Deleted thirty-one days ago: past the standard thirty.
      await env.DB.prepare(
        'UPDATE recycle_bin SET expires_at = ?2 WHERE organization_id = ?1 AND node_id = ?3',
      )
        .bind(tenant.organizationId, isoAt(nowSeconds() - SECONDS_PER_DAY), room.id)
        .run();
      const { entries } = await tenant.api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
      kept[tier] = entries.filter((entry) => entry.nodeId === room.id);
    }
    expect(kept['pro']).toEqual([]);
    expect(kept['business']).toHaveLength(1);
    const left = Date.parse(kept['business']?.[0]?.expiresAt ?? '') - Date.now();
    expect(Math.round(left / (SECONDS_PER_DAY * 1000))).toBe(59);
  });
});

describe('a lapsed subscription', () => {
  const subscribed = {
    stripe_customer_id: null,
    stripe_subscription_id: null,
    paid_seats: 1,
  };

  it('keeps everything working through the grace period', async () => {
    const { tenant } = await lapsing();
    await setOrganizationColumns(tenant.organizationId, {
      ...subscribed,
      subscription_status: 'past_due',
      grace_ends_at: isoAt(nowSeconds() + SECONDS_PER_DAY),
    });
    const { organization } = await tenant.api<{ organization: Organization }>('/api/organization');
    expect(organization.billing.standing).toBe('grace');
    await tenant.api(
      '/api/clients',
      { method: 'POST', json: { name: 'Still open' } },
      HTTP_STATUS.CREATED,
    );
  });

  it('is read-only once the grace period ends, while reads, exports, the portal, and paying still work', async () => {
    const { tenant, site, portalCookie } = await lapsing();
    const graceEnded = isoAt(nowSeconds() - SECONDS_PER_DAY);
    await setOrganizationColumns(tenant.organizationId, {
      ...subscribed,
      subscription_status: 'past_due',
      grace_ends_at: graceEnded,
    });
    const refused = await call('/api/clients', {
      method: 'POST',
      cookie: tenant.cookie,
      json: { name: 'Refused' },
    });
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const body = await refused.json<Refusal>();
    expect(body.error).toBe(API_ERROR.READ_ONLY);
    expect(body.message).toContain(`the grace period ended on ${graceEnded.slice(0, 10)}`);
    expect(body.message).toContain('read-only until the bill is paid');
    const edit = await call(`/api/items/${site.item}`, {
      method: 'PATCH',
      cookie: tenant.cookie,
      json: { name: 'Renamed' },
    });
    expect(edit.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    // Reading, exporting, and the client's portal go on; nothing was taken away.
    expect(await statusOf(call('/api/clients', { cookie: tenant.cookie }))).toBe(HTTP_STATUS.OK);
    expect(await statusOf(call('/api/export', { cookie: tenant.cookie }))).toBe(HTTP_STATUS.OK);
    expect(
      await statusOf(call(`/api/properties/${site.property}/report`, { cookie: tenant.cookie })),
    ).toBe(HTTP_STATUS.OK);
    expect(await statusOf(call(`/api/clients/${site.client}`, { cookie: portalCookie }))).toBe(
      HTTP_STATUS.OK,
    );
    const asked = await call(`/api/clients/${site.client}/service-requests`, {
      method: 'POST',
      cookie: portalCookie,
      json: { title: 'The printer', body: '', propertyId: site.property },
    });
    expect(asked.status).toBe(HTTP_STATUS.CREATED);
    // A person's own account, and paying, are never held.
    const profile = await call('/api/users/me', {
      method: 'PATCH',
      cookie: tenant.cookie,
      json: { displayName: 'Still me' },
    });
    expect(profile.status).toBe(HTTP_STATUS.OK);
    const pay = await call('/api/organization/billing/portal', {
      method: 'POST',
      cookie: tenant.cookie,
    });
    expect(pay.status).not.toBe(HTTP_STATUS.PAYMENT_REQUIRED);
  });

  it('is read-only once a trial ends unsubscribed with more people than the Free plan has seats, and once a subscription is canceled, kept thirty days', async () => {
    const trial = await lapsing();
    // A second staff member: more than the Free plan's one seat, so the ended
    // trial cannot fall to it and stays read-only.
    await trial.tenant.api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: `second-${token()}`,
          email: '',
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const ended = isoAt(nowSeconds() - SECONDS_PER_DAY);
    await setOrganizationColumns(trial.tenant.organizationId, { trial_ends_at: ended });
    const afterTrial = await call('/api/clients', {
      method: 'POST',
      cookie: trial.tenant.cookie,
      json: { name: 'Refused' },
    });
    expect(afterTrial.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const trialRefusal = await afterTrial.json<Refusal>();
    expect(trialRefusal.message).toContain(`The trial ended on ${ended.slice(0, 10)}`);
    const cancelled = await lapsing();
    await setOrganizationColumns(cancelled.tenant.organizationId, {
      ...subscribed,
      subscription_status: 'canceled',
      subscription_ended_at: ended,
    });
    const keptUntil = isoAt(nowSeconds() - SECONDS_PER_DAY + 30 * SECONDS_PER_DAY);
    const { organization } = await cancelled.tenant.api<{ organization: Organization }>(
      '/api/organization',
    );
    expect(organization.billing.standing).toBe('cancelled');
    expect(organization.billing.keptUntil?.slice(0, 10)).toBe(keptUntil.slice(0, 10));
    const afterCancel = await call('/api/clients', {
      method: 'POST',
      cookie: cancelled.tenant.cookie,
      json: { name: 'Refused' },
    });
    expect(afterCancel.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const cancelRefusal = await afterCancel.json<Refusal>();
    expect(cancelRefusal.message).toContain(`its data is kept until ${keptUntil.slice(0, 10)}`);
    // Nothing is deleted for the lapse.
    const { clients } = await cancelled.tenant.api<{ clients: { id: string }[] }>('/api/clients');
    expect(clients.map((client) => client.id)).toContain(cancelled.site.client);
  });
});
