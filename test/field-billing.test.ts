// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, TRIAL_SECONDS } from '../shared/constants.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import {
  as,
  billingWorker,
  heldSubscription,
  organizationOf,
  type PurchaseRefusal,
  stripeRequests,
  subscribedTenant,
} from './billing/worker.ts';
import { TEST_STRIPE } from './fixtures.ts';
import { login } from './helpers.ts';
import { freshAddress, freshStart, type IdentityWorker } from './identity.ts';
import { createTenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Invitation } from '../shared/schemas/invitation.ts';
import type { StripeRequest } from './billing/fake-stripe.ts';

// Field seats on a subscription, through the real Worker and the Stripe test
// double. A field seat is a second item on the subscription, on the field
// seat's Price for the subscription's interval, with its own quantity, bought
// and given back by the staff seats' flow: inviting a field technician past the
// field seats paid for first shows the prorated price of one more and buys
// nothing; confirming buys it at that price (the first one adds the item);
// revoking gives it back from the next renewal with no proration (the last one
// takes the item off). The staff quantity never moves. Checkout carries the
// field seats in use; the prices route shows what a field seat costs.

const PASSWORD = 'field-billing-phrase-2026-x';

let worker: IdentityWorker;

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

async function inviteField(cookie: string, extra: Record<string, unknown> = {}): Promise<Response> {
  return await as(worker, cookie, '/api/invitations', 'POST', {
    email: freshAddress('field'),
    role: 'field',
    ...extra,
  });
}

function lastOf(
  requests: readonly StripeRequest[],
  match: (request: StripeRequest) => boolean,
): StripeRequest | undefined {
  return requests.findLast((request) => match(request));
}

const isPreview = (request: StripeRequest): boolean =>
  request.path === '/v1/invoices/create_preview';
const isUpdate = (request: StripeRequest): boolean =>
  request.method === 'POST' && request.path.startsWith('/v1/subscriptions/');

describe('a field seat on a subscription', () => {
  it('prices the first one as a new item, buys it on confirmation, and gives it back without proration', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const asked = await inviteField(tenant.cookie);
    expect(asked.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await asked.json<PurchaseRefusal>();
    expect(refusal.error).toBe(API_ERROR.SEAT_PURCHASE_REQUIRED);
    expect(refusal.seatPurchase).toMatchObject({
      kind: 'field',
      quantity: 1,
      currency: 'usd',
      interval: 'month',
    });
    expect(refusal.seatPurchase.amountDue).toBeGreaterThan(0);
    expect(refusal.seatPurchase.amountDue).toBeLessThanOrEqual(
      TEST_STRIPE.amounts.price_fieldmonth,
    );
    expect(refusal.message).toContain('Every field seat the subscription pays for is taken.');
    expect(refusal.message).toContain('then 1 field seats are billed');
    const preview = lastOf(await stripeRequests(subscriptionId), isPreview);
    expect(preview?.form).toMatchObject({
      'subscription_details[items][0][price]': TEST_STRIPE.prices.field.month,
      'subscription_details[items][0][quantity]': '1',
      'subscription_details[proration_behavior]': 'always_invoice',
    });
    const unchanged = await heldSubscription(subscriptionId);
    expect(unchanged.items.data).toHaveLength(1);
    expect(worker.mails).toHaveLength(0);

    const bought = await inviteField(tenant.cookie, {
      addSeat: { prorationDate: refusal.seatPurchase.prorationDate },
    });
    expect(bought.status).toBe(HTTP_STATUS.CREATED);
    const { invitation } = await bought.json<{ invitation: Invitation }>();
    expect(invitation.role).toBe('field');
    const update = lastOf(await stripeRequests(subscriptionId), isUpdate);
    expect(update?.form).toMatchObject({
      'items[0][price]': TEST_STRIPE.prices.field.month,
      'items[0][quantity]': '1',
      proration_behavior: 'always_invoice',
    });
    expect(update?.idempotencyKey).toMatch(/^field-seats-/u);
    const held = await heldSubscription(subscriptionId);
    expect(held.items.data.map((item) => [item.price.id, item.quantity])).toEqual([
      [TEST_STRIPE.prices.pro.month, 1],
      [TEST_STRIPE.prices.field.month, 1],
    ]);
    const paid = await organizationOf(worker, tenant.cookie);
    expect(paid.billing).toMatchObject({ paidSeats: 1, paidFieldSeats: 1 });
    expect(paid.seats).toMatchObject({ used: 1, field: { used: 1, cap: 1 } });
    const audit = await as(worker, tenant.cookie, '/api/audit?action=billing_seats_changed');
    const { events } = await audit.json<{ events: AuditEvent[] }>();
    expect(events.map((event) => event.detail)).toContain(
      '0 → 1 paid field seats, charged now for the rest of the period',
    );

    const revoked = await as(worker, tenant.cookie, `/api/invitations/${invitation.id}`, 'DELETE');
    expect(revoked.status).toBe(HTTP_STATUS.NO_CONTENT);
    const release = lastOf(await stripeRequests(subscriptionId), isUpdate);
    expect(release?.form).toMatchObject({
      'items[0][deleted]': 'true',
      proration_behavior: 'none',
    });
    const after = await heldSubscription(subscriptionId);
    expect(after.items.data.map((item) => item.price.id)).toEqual([TEST_STRIPE.prices.pro.month]);
    const given = await organizationOf(worker, tenant.cookie);
    expect(given.billing).toMatchObject({ paidSeats: 1, paidFieldSeats: 0 });
  });

  it('adds to the field item once it exists, and never moves the staff seats', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 2 });
    const firstAsked = await inviteField(tenant.cookie);
    const first = await firstAsked.json<PurchaseRefusal>();
    await inviteField(tenant.cookie, {
      addSeat: { prorationDate: first.seatPurchase.prorationDate },
    });
    const withField = await heldSubscription(subscriptionId);
    const fieldItem = withField.items.data.find(
      (item) => item.price.id === TEST_STRIPE.prices.field.month,
    );
    const secondAsked = await inviteField(tenant.cookie);
    const second = await secondAsked.json<PurchaseRefusal>();
    expect(second.seatPurchase).toMatchObject({ kind: 'field', quantity: 2 });
    const preview = lastOf(await stripeRequests(subscriptionId), isPreview);
    expect(preview?.form).toMatchObject({
      'subscription_details[items][0][id]': fieldItem?.id,
      'subscription_details[items][0][quantity]': '2',
    });
    await inviteField(tenant.cookie, {
      addSeat: { prorationDate: second.seatPurchase.prorationDate },
    });
    const held = await heldSubscription(subscriptionId);
    expect(held.items.data.map((item) => item.quantity)).toEqual([2, 2]);
    // A staff invitation is still priced against the staff item, apart.
    const staff = await as(worker, tenant.cookie, '/api/invitations', 'POST', {
      email: freshAddress('staff'),
      role: 'user',
    });
    expect(staff.status).toBe(HTTP_STATUS.CREATED);
    const staffMore = await as(worker, tenant.cookie, '/api/invitations', 'POST', {
      email: freshAddress('staff'),
      role: 'user',
    });
    const staffRefusal = await staffMore.json<PurchaseRefusal>();
    expect(staffRefusal.seatPurchase).toMatchObject({ kind: 'staff', quantity: 3 });
  });

  it('is refused at a field seat Price this server does not sell at the subscription’s interval', async () => {
    const yearlyOnly = billingWorker({
      STRIPE_PRICES: JSON.stringify({
        ...TEST_STRIPE.prices,
        field: { year: TEST_STRIPE.prices.field.year },
      }),
    });
    const { tenant } = await subscribedTenant(yearlyOnly, PASSWORD, { quantity: 1 });
    const response = await as(yearlyOnly, tenant.cookie, '/api/invitations', 'POST', {
      email: freshAddress('field'),
      role: 'field',
    });
    expect(response.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await response.text()).toContain('Field seats are not sold here');
  });
});

describe('field seats at Checkout and on Billing', () => {
  it('sends Checkout the field seats in use on the field Price, and refuses a plan without them', async () => {
    const tenant = await createTenant(`field-co-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    await as(worker, tenant.cookie, '/api/users', 'POST', {
      username: `tech-co-${crypto.randomUUID().slice(0, 6)}`,
      email: '',
      role: 'field',
      password: PASSWORD,
      mustChangePassword: false,
    });
    const checkout = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'pro',
      interval: 'year',
    });
    expect(checkout.status).toBe(HTTP_STATUS.OK);
    const session = lastOf(
      await stripeRequests('/v1/checkout/sessions'),
      (request) => request.form['client_reference_id'] === tenant.organizationId,
    );
    expect(session?.form).toMatchObject({
      'line_items[0][price]': TEST_STRIPE.prices.pro.year,
      'line_items[0][quantity]': '1',
      'line_items[1][price]': TEST_STRIPE.prices.field.year,
      'line_items[1][quantity]': '1',
    });
    const starter = await as(worker, tenant.cookie, '/api/organization/billing/checkout', 'POST', {
      tier: 'starter',
      interval: 'month',
    });
    expect(starter.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await starter.text()).toContain('The Starter plan has no field seats');
  });

  it('shows what a field seat costs, from its Stripe Prices', async () => {
    const tenant = await createTenant(`field-pr-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'pro',
    });
    const response = await as(worker, tenant.cookie, '/api/organization/billing/prices');
    expect(response.status).toBe(HTTP_STATUS.OK);
    const { fieldPrices } = await response.json<{ fieldPrices: unknown[] }>();
    expect(fieldPrices).toEqual([
      { interval: 'month', unitAmount: TEST_STRIPE.amounts.price_fieldmonth, currency: 'usd' },
      { interval: 'year', unitAmount: TEST_STRIPE.amounts.price_fieldyear, currency: 'usd' },
    ]);
  });
});
