// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  BILLING_CANCELLED_KEEP_SECONDS,
  BILLING_GRACE_SECONDS,
  BILLING_RECONCILE_HOUR_UTC,
  BILLING_TRIAL_CHECKOUT_SECONDS,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  STRIPE_CHECKOUT_MIN_TRIAL_SECONDS,
  TRIAL_SECONDS,
} from '../shared/constants.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { createUser } from '../worker/db/users.ts';
import { loadConfig } from '../worker/env.ts';
import { scheduledFor } from '../worker/index.ts';
import { reconcileBilling } from '../worker/routes/billing.ts';
import {
  as,
  billingWorker,
  deliver,
  heldSubscription,
  organizationOf,
  seedPrice,
  seedSubscription,
  stripeEvent,
  stripeRequests,
  stripeToken,
  subscribedTenant,
  subscriptionObject,
} from './billing/worker.ts';
import { TEST_STRIPE } from './fixtures.ts';
import { apiClient, call, errorCode, login, signInAs } from './helpers.ts';
import { freshStart, type IdentityWorker, statusOf } from './identity.ts';
import { createSite } from './site.ts';
import { createTenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';

// Billing through the real Worker, with Stripe answered by its test double
// (test/billing/fake-stripe.ts) and every webhook a signed fixture: a genuine
// event is applied once; a wrong secret, a stale timestamp, a tampered body,
// and a malformed header are refused with nothing written; a replayed event id
// is acknowledged and not applied again; an event type billing does not read is
// acknowledged and ignored; an older event delivered after a newer one never
// rolls the state back. Checkout and the portal are an owner's or admin's,
// carry the organization, the trial without a card, and the same-origin return
// pages; without Stripe they say billing is not set up. The nightly
// reconciliation reads each live subscription back and repairs drift, with an
// audit row. The S3 follow-ups: Checkout carries the trial's own end to the
// second (or Stripe's earliest when less than two days are left); the
// organization is shown the trial and the subscription that govern it, nothing
// of one that ended; and each plan's price per seat is read from its Stripe
// Price, a few minutes at a time.

const PASSWORD = 'billing phrase for these tests';
/** How far a moment the Worker stamped may lie from one the test reads: the test's own few seconds. */
const CLOCK_SLACK_SECONDS = 30;

let worker: IdentityWorker;
let ownerCookie = '';

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  ownerCookie = await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

/** The organization's subscription columns, as stored. */
async function stored(organizationId: string): Promise<Record<string, unknown>> {
  return (
    (await env.DB.prepare(
      `SELECT plan_tier, stripe_customer_id, stripe_subscription_id, subscription_status, paid_seats,
         cancel_at_period_end, grace_ends_at, billing_synced_at FROM organizations WHERE id = ?1`,
    )
      .bind(organizationId)
      .first()) ?? {}
  );
}

/** How an event was answered, as recorded. */
async function recorded(eventId: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT outcome FROM stripe_events WHERE id = ?1')
    .bind(eventId)
    .first<{ outcome: string }>();
  return row?.outcome ?? null;
}

async function auditOf(cookie: string, action: string): Promise<AuditEvent[]> {
  const { events } = await apiClient(cookie)<{ events: AuditEvent[] }>(
    `/api/audit?action=${action}`,
  );
  return events;
}

describe('the Stripe webhook', () => {
  it('writes a genuine subscription event into its organization, once, with an audit row', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      quantity: 3,
    });
    expect(await stored(tenant.organizationId)).toMatchObject({
      plan_tier: 'pro',
      stripe_customer_id: customer,
      stripe_subscription_id: subscriptionId,
      subscription_status: 'active',
      paid_seats: 3,
    });
    const { billing, seats } = await organizationOf(worker, tenant.cookie);
    expect(billing).toMatchObject({
      available: true,
      standing: 'active',
      status: 'active',
      interval: 'month',
      paidSeats: 3,
      portal: true,
    });
    // A paid plan takes any number of staff seats: no most, only what is paid for.
    expect(seats).toMatchObject({ used: 1, cap: 3, max: null });
    const rows = await auditOf(tenant.cookie, 'billing_subscription_updated');
    expect(rows.map((row) => row.detail).toSorted()).toEqual([
      'Checkout completed',
      'Pro monthly, 3 seats, active',
    ]);
    expect(rows[0]?.actorId).toBeNull();
  });

  it('refuses a wrong secret, a stale or future timestamp, a tampered body, and a bad header with 400, writing nothing', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const before = await stored(tenant.organizationId);
    const changed = subscriptionObject({
      id: subscriptionId,
      customer,
      status: 'canceled',
      endedAt: nowSeconds(),
    });
    const event = stripeEvent({ type: 'customer.subscription.updated', object: changed });
    const tampered = stripeEvent({
      id: String(event['id']),
      type: 'customer.subscription.updated',
      created: Number(event['created']),
      object: { ...changed, status: 'active', items: { object: 'list', data: [] } },
    });
    const forgeries = [
      { secret: 'whsec_forged' },
      { timestamp: nowSeconds() - 6 * 60 },
      { timestamp: nowSeconds() + 6 * 60 },
      { sent: tampered },
      { header: `t=${String(nowSeconds())}` },
      { header: '' },
    ];
    const answered: string[] = [];
    for (const forgery of forgeries) {
      const response = await deliver(worker, event, forgery);
      answered.push(`${String(response.status)} ${await response.text()}`);
    }
    expect(answered.filter((answer) => !answer.startsWith('400 '))).toEqual([]);
    expect(answered.every((answer) => answer.includes('The Stripe signature did not verify'))).toBe(
      true,
    );
    expect(await recorded(String(event['id']))).toBeNull();
    expect(await stored(tenant.organizationId)).toEqual(before);
    // The same event, genuinely signed, is applied.
    const genuine = await deliver(worker, event);
    expect(genuine.status).toBe(HTTP_STATUS.OK);
    expect(await stored(tenant.organizationId)).toMatchObject({ subscription_status: 'canceled' });
  });

  it('acknowledges a replayed event id without applying it again', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const event = stripeEvent({
      type: 'customer.subscription.updated',
      created: nowSeconds() + 10,
      object: subscriptionObject({ id: subscriptionId, customer, quantity: 4 }),
    });
    const first = await deliver(worker, event);
    expect(await first.json()).toEqual({ received: true, outcome: 'applied' });
    // Drift written behind the event's back: a second application would undo it.
    await env.DB.prepare('UPDATE organizations SET paid_seats = 7 WHERE id = ?1')
      .bind(tenant.organizationId)
      .run();
    const replay = await deliver(worker, event);
    expect(replay.status).toBe(HTTP_STATUS.OK);
    expect(await replay.json()).toEqual({ received: true, outcome: 'duplicate' });
    expect(await stored(tenant.organizationId)).toMatchObject({ paid_seats: 7 });
    const rows = await auditOf(tenant.cookie, 'billing_subscription_updated');
    expect(rows.filter((row) => row.detail === 'Pro monthly, 4 seats, active')).toHaveLength(1);
  });

  it('acknowledges an event type it does not read, and ignores it', async () => {
    const event = stripeEvent({ type: 'customer.created', object: { id: `cus_${stripeToken()}` } });
    const response = await deliver(worker, event);
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(await response.json()).toEqual({ received: true, outcome: 'ignored' });
    expect(await recorded(String(event['id']))).toBe('ignored');
  });

  it('never lets an older event delivered late roll back a newer one', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const at = nowSeconds();
    const newer = stripeEvent({
      type: 'customer.subscription.updated',
      created: at + 20,
      object: subscriptionObject({ id: subscriptionId, customer, quantity: 4 }),
    });
    const older = stripeEvent({
      type: 'customer.subscription.updated',
      created: at + 10,
      object: subscriptionObject({ id: subscriptionId, customer, quantity: 2, status: 'past_due' }),
    });
    await deliver(worker, newer);
    const late = await deliver(worker, older);
    expect(await late.json()).toEqual({ received: true, outcome: 'stale' });
    expect(await recorded(String(older['id']))).toBe('stale');
    expect(await stored(tenant.organizationId)).toMatchObject({
      subscription_status: 'active',
      paid_seats: 4,
      billing_synced_at: at + 20,
    });
    // A later one still applies.
    await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.updated',
        created: at + 30,
        object: subscriptionObject({ id: subscriptionId, customer, quantity: 6 }),
      }),
    );
    expect(await stored(tenant.organizationId)).toMatchObject({ paid_seats: 6 });
  });

  it('starts the grace period when the subscription goes past due, and records the invoices', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const at = nowSeconds() + 5;
    const invoice = {
      object: 'invoice',
      customer,
      amount_due: 2500,
      amount_paid: 0,
      currency: 'usd',
    };
    await deliver(worker, stripeEvent({ type: 'invoice.payment_failed', object: invoice }));
    await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.updated',
        created: at,
        object: subscriptionObject({ id: subscriptionId, customer, status: 'past_due' }),
      }),
    );
    const { billing } = await organizationOf(worker, tenant.cookie);
    expect(billing).toMatchObject({
      standing: 'grace',
      status: 'past_due',
      graceEndsAt: isoAt(at + BILLING_GRACE_SECONDS),
    });
    await deliver(
      worker,
      stripeEvent({ type: 'invoice.paid', object: { ...invoice, amount_paid: 2500 } }),
    );
    const [failed] = await auditOf(tenant.cookie, 'billing_payment_failed');
    expect(failed?.detail).toBe('$25.00 could not be collected');
    const [paid] = await auditOf(tenant.cookie, 'billing_payment_received');
    expect(paid?.detail).toBe('$25.00 paid');
  });

  it('answers 400 for an event it cannot read, and 503 where billing is not set up', async () => {
    const unreadable = await deliver(worker, { id: 'evt_x', type: 'invoice.paid' });
    expect(unreadable.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const badObject = await deliver(
      worker,
      stripeEvent({ type: 'customer.subscription.updated', object: { id: 'sub_x' } }),
    );
    expect(badObject.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const off = await call('/api/billing/stripe', { method: 'POST', json: {} });
    expect(off.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await errorCode(off)).toBe(API_ERROR.BILLING_UNAVAILABLE);
  });
});

describe('Checkout and the Billing Portal', () => {
  it('say billing is not set up where Stripe is not, and the installation goes on as before', async () => {
    const cookie = ownerCookie;
    const { organization } = await apiClient(cookie)<{
      organization: { billing: { available: boolean; offers: unknown[]; standing: string } };
    }>('/api/organization');
    expect(organization.billing).toMatchObject({
      available: false,
      offers: [],
      standing: 'unbilled',
    });
    const refused = await call('/api/organization/billing/checkout', {
      method: 'POST',
      cookie,
      json: { tier: 'pro', interval: 'month' },
    });
    expect(refused.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await refused.text()).toContain('Billing is not set up on this server');
  });

  it('send an organization on its trial to Checkout with its trial’s own end, to the second, and no card', async () => {
    // Thirteen days and twenty-three hours left: a count of whole days would
    // say thirteen and end Stripe's trial most of a day early.
    const trialEnd = nowSeconds() + TRIAL_SECONDS - SECONDS_PER_HOUR;
    const tenant = await createTenant(`trial-${stripeToken()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(trialEnd),
    });
    const { billing } = await organizationOf(worker, tenant.cookie);
    const { offers } = billing;
    expect(offers).toEqual([
      { tier: 'starter', interval: 'month' },
      { tier: 'pro', interval: 'month' },
      { tier: 'pro', interval: 'year' },
      { tier: 'business', interval: 'month' },
    ]);
    const response = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'year',
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const { url } = await response.json<{ url: string }>();
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/u);
    const [sent] = await stripeRequests(tenant.organizationId);
    expect(sent?.path).toBe('/v1/checkout/sessions');
    expect(sent?.form).toMatchObject({
      mode: 'subscription',
      'line_items[0][price]': TEST_STRIPE.prices.pro.year,
      'line_items[0][quantity]': '1',
      client_reference_id: tenant.organizationId,
      'metadata[organization_id]': tenant.organizationId,
      'subscription_data[metadata][organization_id]': tenant.organizationId,
      'subscription_data[trial_end]': String(trialEnd),
      'subscription_data[trial_settings][end_behavior][missing_payment_method]': 'cancel',
      payment_method_collection: 'if_required',
      success_url: 'http://localhost/billing/success',
      cancel_url: 'http://localhost/billing/cancel',
    });
    expect(sent?.form['subscription_data[trial_period_days]']).toBeUndefined();
    // The session lasts an hour, so the trial end it carries is still Stripe's 48 hours ahead when it is completed.
    expect(
      Math.abs(Number(sent?.form['expires_at']) - (nowSeconds() + BILLING_TRIAL_CHECKOUT_SECONDS)),
    ).toBeLessThan(CLOCK_SLACK_SECONDS);
    expect(sent?.form['automatic_tax[enabled]']).toBeUndefined();
    const [started] = await auditOf(tenant.cookie, 'billing_checkout_started');
    expect(started?.detail).toBe(`Pro yearly, 1 seat, trial until ${isoAt(trialEnd)}`);
  });

  it('end Stripe’s trial at the earliest Stripe allows when less than two days are left, never before the organization’s', async () => {
    const ownEnd = nowSeconds() + 3 * SECONDS_PER_HOUR;
    const tenant = await createTenant(`late-${stripeToken()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(ownEnd),
    });
    const response = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    // The double refuses a trial end less than 48 hours ahead, as Stripe does.
    expect(response.status).toBe(HTTP_STATUS.OK);
    const [sent] = await stripeRequests(tenant.organizationId);
    const trialEnd = Number(sent?.form['subscription_data[trial_end]']);
    expect(trialEnd).toBeGreaterThan(ownEnd);
    expect(
      Math.abs(
        trialEnd -
          (nowSeconds() + STRIPE_CHECKOUT_MIN_TRIAL_SECONDS + BILLING_TRIAL_CHECKOUT_SECONDS),
      ),
    ).toBeLessThan(CLOCK_SLACK_SECONDS);
    expect(sent?.form['payment_method_collection']).toBe('if_required');
  });

  it('charge at once once the trial is over, even while the organization is read-only, and add tax where it is on', async () => {
    const taxed = billingWorker({ STRIPE_AUTOMATIC_TAX: 'on' });
    const tenant = await createTenant(`ended-${stripeToken()}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() - SECONDS_PER_DAY),
    });
    const response = await as(taxed, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'starter',
      interval: 'month',
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const [sent] = await stripeRequests(tenant.organizationId);
    expect(sent?.form['subscription_data[trial_end]']).toBeUndefined();
    expect(sent?.form['payment_method_collection']).toBeUndefined();
    expect(sent?.form['expires_at']).toBeUndefined();
    expect(sent?.form).toMatchObject({
      'automatic_tax[enabled]': 'true',
      'tax_id_collection[enabled]': 'true',
      billing_address_collection: 'required',
    });
  });

  it('refuse a plan not sold, a second subscription, too many seats for the tier, and the installation’s own organization', async () => {
    const { tenant } = await subscribedTenant(worker, PASSWORD);
    const second = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    expect(second.status).toBe(HTTP_STATUS.CONFLICT);
    const crowded = await createTenant(`crowd-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    for (let seat = 0; seat < 3; seat += 1) {
      await createUser(env.DB, crowded.organizationId, {
        username: `crowd-${stripeToken()}`,
        email: '',
        role: 'user',
        passwordHash: await hashPassword(PASSWORD),
        mustChangePassword: false,
        clientScope: null,
        invitedBy: null,
      });
    }
    // The paid plans take any number of staff seats, so four go to Checkout on Starter;
    // a cap the operator puts on a tier still holds there.
    const uncapped = await as(
      worker,
      crowded.cookie,
      '/api/organization/billing/checkout',
      'POST',
      {
        tier: 'starter',
        interval: 'month',
      },
    );
    expect(uncapped.status).toBe(HTTP_STATUS.OK);
    const shipped = loadConfig(env).tiers;
    if (shipped === null) {
      throw new Error('wrangler.jsonc sets PLAN_TIERS');
    }
    const capped = billingWorker({
      PLAN_TIERS: JSON.stringify({ ...shipped, starter: { ...shipped.starter, seats: 3 } }),
    });
    const tooMany = await as(capped, crowded.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'starter',
      interval: 'month',
    });
    expect(tooMany.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await tooMany.text()).toContain('at most 3 staff seats');
    const notSold = await as(worker, crowded.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'business',
      interval: 'year',
    });
    expect(notSold.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await notSold.text()).toContain('not sold yearly');
    const own = await as(worker, ownerCookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    expect(own.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await stored(DEFAULT_ORGANIZATION_ID)).toMatchObject({
      plan_tier: null,
      stripe_customer_id: null,
    });
  });

  it('open the portal for a subscribed organization, returning to Billing, and are a manager’s', async () => {
    const { tenant, customer } = await subscribedTenant(worker, PASSWORD);
    const response = await as(worker, tenant.cookie, '/api/organization/billing/portal', 'POST');
    expect(response.status).toBe(HTTP_STATUS.OK);
    const { url } = await response.json<{ url: string }>();
    expect(url).toMatch(/^https:\/\/billing\.stripe\.com\//u);
    const requests = await stripeRequests(customer);
    const portal = requests.find((request) => request.path === '/v1/billing_portal/sessions');
    expect(portal?.form).toEqual({ customer, return_url: 'http://localhost/billing' });
    const member = await createUser(env.DB, tenant.organizationId, {
      username: `member-${stripeToken()}`,
      email: '',
      role: 'user',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
    const memberCookie = await signInAs(member.username, PASSWORD);
    const refused = await as(worker, memberCookie, '/api/organization/billing/portal', 'POST');
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    // An admin limited to one client manages that client's records, not the bill.
    const { client } = await createSite(tenant.api, { client: 'Limited', property: 'HQ' });
    const limited = await createUser(env.DB, tenant.organizationId, {
      username: `limited-${stripeToken()}`,
      email: '',
      role: 'admin',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
      clientScope: client,
      invitedBy: null,
    });
    const limitedCookie = await signInAs(limited.username, PASSWORD);
    const kept = await as(worker, limitedCookie, '/api/organization/billing/portal', 'POST');
    expect(kept.status).toBe(HTTP_STATUS.FORBIDDEN);
    const unsubscribed = await createTenant(`new-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    const none = await as(worker, unsubscribed.cookie, '/api/organization/billing/portal', 'POST');
    expect(none.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('open the portal at the cancellation of the subscription, and return to Billing after it', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const portal = async (json: unknown) =>
      await as(worker, tenant.cookie, '/api/organization/billing/portal', 'POST', json);
    expect(await statusOf(portal({ cancel: true }))).toBe(HTTP_STATUS.OK);
    const [request] = await stripeRequests(subscriptionId);
    expect(request).toMatchObject({
      path: '/v1/billing_portal/sessions',
      form: {
        customer,
        return_url: 'http://localhost/billing',
        'flow_data[type]': 'subscription_cancel',
        'flow_data[subscription_cancel][subscription]': subscriptionId,
        'flow_data[after_completion][type]': 'redirect',
        'flow_data[after_completion][redirect][return_url]': 'http://localhost/billing',
      },
    });
    const [opened] = await auditOf(tenant.cookie, 'billing_portal_opened');
    expect(opened?.detail).toBe('to cancel the subscription');
    // Without `cancel` it is the portal's front page, as it always was.
    for (const json of [{}, { cancel: false }]) {
      expect(await statusOf(portal(json))).toBe(HTTP_STATUS.OK);
    }
    expect(await stripeRequests(subscriptionId)).toHaveLength(1);
    expect(await statusOf(portal({ cancel: 'yes' }))).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('open no cancellation where there is nothing to cancel, or it is canceled already', async () => {
    const cancel = async (cookie: string) =>
      await as(worker, cookie, '/api/organization/billing/portal', 'POST', { cancel: true });
    const unsubscribed = await createTenant(`none-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    expect(await statusOf(cancel(unsubscribed.cookie))).toBe(HTTP_STATUS.CONFLICT);
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const told = async (type: string, shape: { status?: string; cancelAt?: number }) => {
      const response = await deliver(
        worker,
        stripeEvent({
          type,
          created: nowSeconds() + 1,
          object: subscriptionObject({
            id: subscriptionId,
            customer,
            organizationId: tenant.organizationId,
            ...shape,
          }),
        }),
      );
      expect(response.status).toBe(HTTP_STATUS.OK);
    };
    await told('customer.subscription.updated', { cancelAt: nowSeconds() + SECONDS_PER_DAY });
    const ending = await cancel(tenant.cookie);
    expect(ending.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await ending.text()).toContain('already set to end');
    await told('customer.subscription.deleted', { status: 'canceled' });
    expect(await statusOf(cancel(tenant.cookie))).toBe(HTTP_STATUS.CONFLICT);
    // The portal itself still opens: the invoices are there.
    const invoices = await as(worker, tenant.cookie, '/api/organization/billing/portal', 'POST');
    expect(invoices.status).toBe(HTTP_STATUS.OK);
  });

  it('answer 502 with Stripe’s words when Stripe refuses', async () => {
    const wrongKey = billingWorker({ STRIPE_SECRET_KEY: 'sk_test_wrong' });
    const tenant = await createTenant(`key-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    const response = await as(
      wrongKey,
      tenant.cookie,
      '/api/organization/billing/checkout',
      'POST',
      {
        tier: 'pro',
        interval: 'month',
      },
    );
    expect(response.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    expect(await response.json()).toMatchObject({
      error: API_ERROR.BILLING_UNAVAILABLE,
      message: 'Stripe refused: Invalid API Key provided',
    });
  });
});

describe('the plan the organization is shown', () => {
  it('shows the subscription’s own trial end while it is on Stripe’s trial, not the organization’s', async () => {
    const ownEnd = nowSeconds() + TRIAL_SECONDS;
    const stripeEnd = nowSeconds() + TRIAL_SECONDS - SECONDS_PER_DAY;
    const { tenant } = await subscribedTenant(worker, PASSWORD, {
      status: 'trialing',
      trialEndsAt: isoAt(ownEnd),
      trialEnd: stripeEnd,
    });
    const { trialEndsAt, billing } = await organizationOf(worker, tenant.cookie);
    expect(trialEndsAt).toBe(isoAt(stripeEnd));
    expect(billing).toMatchObject({
      standing: 'active',
      status: 'trialing',
      periodEnd: isoAt(stripeEnd),
    });
  });

  it('shows no trial once a paid subscription governs, and gives it the tier’s seats rather than the trial’s', async () => {
    const { tenant } = await subscribedTenant(worker, PASSWORD, {
      quantity: 2,
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const { trialEndsAt, seats, billing } = await organizationOf(worker, tenant.cookie);
    expect(trialEndsAt).toBeNull();
    expect(seats).toMatchObject({ cap: 2, max: null });
    expect(billing).toMatchObject({ standing: 'active', interval: 'month', paidSeats: 2 });
  });

  it('shows nothing of a subscription canceled during the trial, and the trial again', async () => {
    const ownEnd = isoAt(nowSeconds() + TRIAL_SECONDS);
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      trialEndsAt: ownEnd,
    });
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
          // Canceled in its trial, it paid for nothing past the cancellation.
          periodEnd: ended,
          endedAt: ended,
        }),
      }),
    );
    const during = await organizationOf(worker, tenant.cookie);
    expect(during.trialEndsAt).toBe(ownEnd);
    expect(during.billing).toMatchObject({
      standing: 'trial',
      status: 'canceled',
      interval: null,
      paidSeats: null,
      periodEnd: null,
      cancelAtPeriodEnd: false,
      keptUntil: null,
    });
    // Once the trial is over too, the organization stands canceled and is told
    // how long its data is kept.
    await env.DB.prepare('UPDATE organizations SET trial_ends_at = ?1 WHERE id = ?2')
      .bind(isoAt(nowSeconds() - SECONDS_PER_HOUR), tenant.organizationId)
      .run();
    const after = await organizationOf(worker, tenant.cookie);
    expect(after.billing).toMatchObject({
      standing: 'cancelled',
      keptUntil: isoAt(ended + BILLING_CANCELLED_KEEP_SECONDS),
    });
  });

  it('keeps the data of an organization refunded and ended inside its period thirty days from that end', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {});
    const ended = nowSeconds();
    const refundedPeriodEnd = ended + 300 * SECONDS_PER_DAY;
    await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.deleted',
        created: ended + 5,
        object: subscriptionObject({
          id: subscriptionId,
          customer,
          status: 'canceled',
          periodEnd: refundedPeriodEnd,
          endedAt: ended,
        }),
      }),
    );
    const { billing } = await organizationOf(worker, tenant.cookie);
    expect(billing).toMatchObject({
      standing: 'cancelled',
      keptUntil: isoAt(ended + BILLING_CANCELLED_KEEP_SECONDS),
    });
  });
});

describe('the plans’ prices', () => {
  it('reads each plan’s price per seat from its Stripe Price, and keeps it a few minutes', async () => {
    const token = stripeToken();
    const flat = `price_${token}flat`;
    const tiered = `price_${token}tiered`;
    const yearly = `price_${token}yearly`;
    await seedPrice({
      id: flat,
      object: 'price',
      currency: 'eur',
      unit_amount: 1500,
      recurring: { interval: 'month', interval_count: 1 },
    });
    await seedPrice({
      id: tiered,
      object: 'price',
      currency: 'eur',
      unit_amount: null,
      recurring: { interval: 'month', interval_count: 1 },
    });
    // Sold here as monthly, but Stripe's Price recurs yearly: no monthly amount is shown for it.
    await seedPrice({
      id: yearly,
      object: 'price',
      currency: 'eur',
      unit_amount: 15_000,
      recurring: { interval: 'year', interval_count: 1 },
    });
    const priced = billingWorker({
      STRIPE_PRICES: JSON.stringify({
        starter: { month: tiered },
        pro: { month: flat },
        business: { month: yearly },
      }),
    });
    const tenant = await createTenant(`prices-${token}`, PASSWORD, { tier: 'pro' });
    const read = async () => {
      const response = await as(priced, tenant.cookie, '/api/organization/billing/prices');
      expect(response.status).toBe(HTTP_STATUS.OK);
      return await response.json<{ prices: unknown[] }>();
    };
    expect(await read()).toEqual({
      prices: [
        { tier: 'starter', interval: 'month', unitAmount: null, currency: 'eur' },
        { tier: 'pro', interval: 'month', unitAmount: 1500, currency: 'eur' },
        { tier: 'business', interval: 'month', unitAmount: null, currency: 'eur' },
      ],
      // No field seat is sold on this server (its STRIPE_PRICES names none).
      fieldPrices: [],
    });
    await read();
    expect(await stripeRequests(`/v1/prices/${flat}`)).toHaveLength(1);
  });

  it('answer 502 when Stripe cannot be read, and are a manager’s on a server with billing', async () => {
    const token = stripeToken();
    const missing = billingWorker({
      STRIPE_PRICES: JSON.stringify({ pro: { month: `price_${token}gone` } }),
    });
    const tenant = await createTenant(`noprice-${token}`, PASSWORD, { tier: 'pro' });
    const failed = await as(missing, tenant.cookie, '/api/organization/billing/prices');
    expect(failed.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    expect(await errorCode(failed)).toBe(API_ERROR.BILLING_UNAVAILABLE);
    const member = await createUser(env.DB, tenant.organizationId, {
      username: `pricer-${token}`,
      email: '',
      role: 'user',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
    const memberCookie = await signInAs(member.username, PASSWORD);
    const refused = await as(worker, memberCookie, '/api/organization/billing/prices');
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    const off = await call('/api/organization/billing/prices', { cookie: ownerCookie });
    expect(off.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
  });
});

describe('the nightly reconciliation', () => {
  const billingEnv = {
    ...env,
    STRIPE_SECRET_KEY: TEST_STRIPE.secretKey,
    STRIPE_WEBHOOK_SECRET: TEST_STRIPE.webhookSecret,
    STRIPE_PRICES: JSON.stringify(TEST_STRIPE.prices),
  };
  /** Tomorrow's run at the reconciliation hour, UTC. */
  const night =
    nowSeconds() -
    (nowSeconds() % SECONDS_PER_DAY) +
    SECONDS_PER_DAY +
    BILLING_RECONCILE_HOUR_UTC * SECONDS_PER_HOUR;

  it('reads each live subscription back and repairs what drifted, with an audit row', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      quantity: 2,
    });
    // An update whose webhook never arrived.
    const held = await heldSubscription(subscriptionId);
    const [item] = held.items.data;
    if (item !== undefined) {
      item.quantity = 5;
    }
    await seedSubscription({ ...held, status: 'past_due', customer });
    await scheduledFor(billingEnv, tenant.organizationId, night - SECONDS_PER_HOUR);
    expect(await stored(tenant.organizationId)).toMatchObject({ paid_seats: 2 });
    await scheduledFor(billingEnv, tenant.organizationId, night);
    expect(await stored(tenant.organizationId)).toMatchObject({
      paid_seats: 5,
      subscription_status: 'past_due',
      grace_ends_at: isoAt(night + BILLING_GRACE_SECONDS),
    });
    const [row] = await auditOf(tenant.cookie, 'billing_reconciled');
    expect(row?.detail).toBe(
      'status, paidSeats, graceEndsAt repaired from Stripe: Pro monthly, 5 seats, past_due',
    );
    // Nothing drifted the next night: no second row.
    await scheduledFor(billingEnv, tenant.organizationId, night + SECONDS_PER_DAY);
    expect(await auditOf(tenant.cookie, 'billing_reconciled')).toHaveLength(1);
  });

  it('leaves an organization without a live subscription, and the installation’s own, alone', async () => {
    const tenant = await createTenant(`idle-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    await scheduledFor(billingEnv, tenant.organizationId, night);
    expect(await auditOf(tenant.cookie, 'billing_reconciled')).toEqual([]);
    expect(
      await reconcileBilling(env.DB, loadConfig(billingEnv), DEFAULT_ORGANIZATION_ID, night),
    ).toBe('skipped');
    expect(await stored(DEFAULT_ORGANIZATION_ID)).toMatchObject({ stripe_customer_id: null });
  });
});
