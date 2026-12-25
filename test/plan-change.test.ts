// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  SEAT_PREVIEW_MAX_AGE_SECONDS,
  SECONDS_PER_DAY,
} from '../shared/constants.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { createUser } from '../worker/db/users.ts';
import { loadConfig } from '../worker/env.ts';
import {
  as,
  billingWorker,
  declineCard,
  deliver,
  heldSubscription,
  organizationOf,
  seedSubscription,
  stripeEvent,
  stripeRequests,
  stripeToken,
  type Subscribed,
  subscribedTenant,
  type SubscribeOptions,
  subscriptionObject,
} from './billing/worker.ts';
import { TEST_STRIPE } from './fixtures.ts';
import { errorCode, login, signInAs } from './helpers.ts';
import { freshStart, type IdentityWorker } from './identity.ts';
import { createTenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { PlanChange } from '../shared/schemas/organization.ts';
import type { StripeRequest } from './billing/fake-stripe.ts';

// Moving a subscription to another plan, or another way to pay, through the real
// Worker and the Stripe test double: the price is shown first and changes
// nothing; confirming it makes the move once, at the moment it was priced at,
// with the staff seats as they were and the field seats carried, moved to the
// new interval's Price, or taken off with a plan that has none; a smaller plan
// leaves a credit; a price that is old, or no longer what the move comes to, is
// not charged; a plan with too few field seats is refused; a declined card changes nothing;
// and a subscription that owes, or is set to end, is sent to the billing portal
// first. A subscriber keeps a Price this server no longer sells, and a
// cancellation made in the portal is shown as one.

const PASSWORD = 'plans-phrase-2026-longer';
const PLAN = '/api/organization/billing/plan';
const PREVIEW = `${PLAN}/preview`;

let worker: IdentityWorker;

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

type Choice = Pick<PlanChange, 'tier' | 'interval'>;
const BUSINESS: Choice = { tier: 'business', interval: 'month' };
const PRO_YEARLY: Choice = { tier: 'pro', interval: 'year' };
const STARTER: Choice = { tier: 'starter', interval: 'month' };

/** What a move costs, as the page asks for it. */
async function priced(cookie: string, choice: Choice, from = worker): Promise<PlanChange> {
  const response = await as(from, cookie, PREVIEW, 'POST', choice);
  expect(response.status).toBe(HTTP_STATUS.OK);
  const { change } = await response.json<{ change: PlanChange }>();
  return change;
}

/** Confirm a move, with the seats and the price that were shown. */
async function confirm(cookie: string, shown: PlanChange, from = worker) {
  const { currency: _currency, periodEnd: _periodEnd, ...confirmed } = shown;
  return await as(from, cookie, PLAN, 'POST', confirmed);
}

/** Field technicians, each taking a field seat. */
async function addTechnicians(organizationId: string, count: number): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  for (let added = 0; added < count; added += 1) {
    await createUser(env.DB, organizationId, {
      username: `tech-${stripeToken()}`,
      email: '',
      role: 'field',
      passwordHash,
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
  }
}

/** The Worker with a Pro plan of at most `fieldSeats` field seats. */
function withProFieldSeats(fieldSeats: number): IdentityWorker {
  const shipped = loadConfig(env).tiers;
  if (shipped === null) {
    throw new Error('wrangler.jsonc sets PLAN_TIERS');
  }
  return billingWorker({
    PLAN_TIERS: JSON.stringify({ ...shipped, pro: { ...shipped.pro, fieldSeats } }),
  });
}

/** A Pro organization, monthly, with staff seats paid for and field seats beside them. */
async function withFieldSeats(field: number, options: SubscribeOptions = {}): Promise<Subscribed> {
  const subscribed = await subscribedTenant(worker, PASSWORD, options);
  const held = await heldSubscription(subscribed.subscriptionId);
  const [staff] = held.items.data;
  held.items.data.push({
    id: `si_field_${subscribed.subscriptionId}`,
    quantity: field,
    price: { id: TEST_STRIPE.prices.field.month },
    current_period_start: staff?.current_period_start ?? 0,
    current_period_end: staff?.current_period_end ?? 0,
  });
  await seedSubscription(held);
  await deliver(worker, stripeEvent({ type: 'customer.subscription.updated', object: held }));
  return subscribed;
}

async function updatesOf(subscriptionId: string): Promise<StripeRequest[]> {
  const requests = await stripeRequests(subscriptionId);
  return requests.filter(
    (request) => request.method === 'POST' && request.path.startsWith('/v1/subscriptions/'),
  );
}

async function itemsOf(subscriptionId: string): Promise<[string, number][]> {
  const held = await heldSubscription(subscriptionId);
  return held.items.data.map((item) => [item.price.id, item.quantity]);
}

describe('moving to another plan', () => {
  it('shows what it costs now and at each renewal first, and changes nothing', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(1, { quantity: 2 });
    const change = await priced(tenant.cookie, BUSINESS);
    expect(change).toMatchObject({
      ...BUSINESS,
      staffSeats: 2,
      fieldSeats: 1,
      credit: 0,
      currency: 'usd',
      renewalAmount:
        2 * TEST_STRIPE.amounts.price_businessmonth + TEST_STRIPE.amounts.price_fieldmonth,
    });
    // The difference between the two plans, for what is left of the month.
    const difference =
      2 * (TEST_STRIPE.amounts.price_businessmonth - TEST_STRIPE.amounts.price_promonth);
    expect(change.amountDue).toBeGreaterThan(0);
    expect(change.amountDue).toBeLessThanOrEqual(difference);
    const { billing } = await organizationOf(worker, tenant.cookie);
    expect(change.periodEnd).toBe(billing.periodEnd);
    expect(await updatesOf(subscriptionId)).toEqual([]);
    expect(await itemsOf(subscriptionId)).toEqual([
      [TEST_STRIPE.prices.pro.month, 2],
      [TEST_STRIPE.prices.field.month, 1],
    ]);
  });

  it('moves a subscription that has field seats too, once, at the price shown', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(1, { quantity: 2 });
    const change = await priced(tenant.cookie, BUSINESS);
    const { prorationDate } = change;
    const moved = await confirm(tenant.cookie, change);
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await itemsOf(subscriptionId)).toEqual([
      [TEST_STRIPE.prices.business.month, 2],
      [TEST_STRIPE.prices.field.month, 1],
    ]);
    const [update] = await updatesOf(subscriptionId);
    expect(update?.form).toMatchObject({
      proration_behavior: 'always_invoice',
      proration_date: String(prorationDate),
      payment_behavior: 'error_if_incomplete',
    });
    expect(update?.idempotencyKey).toBe(
      `plan-${tenant.organizationId}-business-month-${String(prorationDate)}`,
    );
    const organization = await organizationOf(worker, tenant.cookie);
    expect(organization.tier).toBe('business');
    expect(organization.billing).toMatchObject({
      interval: 'month',
      paidSeats: 2,
      paidFieldSeats: 1,
    });
    const audit = await as(worker, tenant.cookie, '/api/audit?action=billing_plan_changed');
    const { events } = await audit.json<{ events: AuditEvent[] }>();
    expect(events.map((event) => event.detail)).toEqual([
      'Pro monthly, 2 seats, active → Business monthly',
    ]);
    // Sent again, it is the plan the organization has.
    const again = await confirm(tenant.cookie, change);
    expect(again.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await updatesOf(subscriptionId)).toHaveLength(1);
  });

  it('starts a new period for another way to pay, with the field seats at that interval’s Price', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(3, { quantity: 1 });
    const change = await priced(tenant.cookie, PRO_YEARLY);
    expect(change).toMatchObject({
      periodEnd: null,
      renewalAmount: TEST_STRIPE.amounts.price_proyear + 3 * TEST_STRIPE.amounts.price_fieldyear,
    });
    const moved = await confirm(tenant.cookie, change);
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await itemsOf(subscriptionId)).toEqual([
      [TEST_STRIPE.prices.pro.year, 1],
      [TEST_STRIPE.prices.field.year, 3],
    ]);
    const { billing } = await organizationOf(worker, tenant.cookie);
    expect(billing).toMatchObject({ interval: 'year', paidFieldSeats: 3 });
  });

  it('keeps the difference as credit for a smaller plan, and drops field seats it does not have', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(1, { quantity: 1 });
    const change = await priced(tenant.cookie, STARTER);
    expect(change).toMatchObject({
      amountDue: 0,
      fieldSeats: 0,
      renewalAmount: TEST_STRIPE.amounts.price_startermonth,
    });
    expect(change.credit).toBeGreaterThan(0);
    const moved = await confirm(tenant.cookie, change);
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await itemsOf(subscriptionId)).toEqual([[TEST_STRIPE.prices.starter.month, 1]]);
  });

  it('refuses a plan without field seats while one is in use', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(1, { quantity: 1 });
    await addTechnicians(tenant.organizationId, 1);
    const refused = await as(worker, tenant.cookie, PREVIEW, 'POST', STARTER);
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining('The Starter plan has no field seats') as string,
    });
    const made = await as(worker, tenant.cookie, PLAN, 'POST', {
      ...STARTER,
      staffSeats: 1,
      fieldSeats: 0,
      amountDue: 0,
      credit: 0,
      renewalAmount: TEST_STRIPE.amounts.price_startermonth,
      prorationDate: nowSeconds(),
    });
    expect(made.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await updatesOf(subscriptionId)).toEqual([]);
  });

  it('refuses a plan with fewer field seats than are in use, and gives up paid ones it has no room for', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(4, {
      quantity: 1,
      price: TEST_STRIPE.prices.business.month,
    });
    await addTechnicians(tenant.organizationId, 2);
    const PRO: Choice = { tier: 'pro', interval: 'month' };
    const one = withProFieldSeats(1);
    const refused = await as(one, tenant.cookie, PREVIEW, 'POST', PRO);
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await refused.json()).toMatchObject({
      message:
        'The Pro plan has at most 1 field seat, and this organization uses 2. Remove some, or choose a larger plan.',
    });
    // Three fit the two in use; the fourth seat paid for is not carried over.
    const three = withProFieldSeats(3);
    const change = await priced(tenant.cookie, PRO, three);
    expect(change).toMatchObject({
      fieldSeats: 3,
      renewalAmount: TEST_STRIPE.amounts.price_promonth + 3 * TEST_STRIPE.amounts.price_fieldmonth,
    });
    const moved = await confirm(tenant.cookie, change, three);
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await itemsOf(subscriptionId)).toEqual([
      [TEST_STRIPE.prices.pro.month, 1],
      [TEST_STRIPE.prices.field.month, 3],
    ]);
  });

  it('charges nothing once the seats changed since the price was shown', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(1, { quantity: 1 });
    const shown = await priced(tenant.cookie, BUSINESS);
    // Another manager buys four seats before this one confirms.
    const held = await heldSubscription(subscriptionId);
    const [staff] = held.items.data;
    if (staff === undefined) {
      throw new Error('the subscription has a staff item');
    }
    await seedSubscription({
      ...held,
      items: { ...held.items, data: [{ ...staff, quantity: 5 }, ...held.items.data.slice(1)] },
    });
    const refused = await confirm(tenant.cookie, shown);
    expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await refused.json()).toMatchObject({
      message:
        'The seats or the price changed since they were shown; look at them again before changing the plan',
    });
    expect(await updatesOf(subscriptionId)).toEqual([]);
    const today = await priced(tenant.cookie, BUSINESS);
    expect(today.staffSeats).toBe(5);
    // A price that is not what the move comes to is not charged either.
    const cheaper = await confirm(tenant.cookie, { ...today, amountDue: today.amountDue - 1 });
    expect(cheaper.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await updatesOf(subscriptionId)).toEqual([]);
    const moved = await confirm(tenant.cookie, today);
    expect(moved.status).toBe(HTTP_STATUS.OK);
  });

  it('charges nothing at a price shown too long ago, or dated ahead', async () => {
    // On its trial nothing is due whenever it is priced, so only the age can refuse it.
    const trialEnd = nowSeconds() + 5 * SECONDS_PER_DAY;
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      status: 'trialing',
      trialEnd,
      trialEndsAt: isoAt(trialEnd),
    });
    const change = await priced(tenant.cookie, BUSINESS);
    for (const prorationDate of [
      nowSeconds() - SEAT_PREVIEW_MAX_AGE_SECONDS - 1,
      nowSeconds() + SEAT_PREVIEW_MAX_AGE_SECONDS,
    ]) {
      const response = await confirm(tenant.cookie, { ...change, prorationDate });
      expect(response.status).toBe(HTTP_STATUS.CONFLICT);
      expect(await response.json()).toMatchObject({
        message: 'The price shown is out of date; look at it again before changing the plan',
      });
    }
    expect(await updatesOf(subscriptionId)).toEqual([]);
  });

  it('changes nothing when the card is declined', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const change = await priced(tenant.cookie, BUSINESS);
    await declineCard(customer);
    const response = await confirm(tenant.cookie, change);
    expect(response.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    expect(await response.json()).toMatchObject({
      message: 'Stripe refused: Your card was declined.',
    });
    expect(await itemsOf(subscriptionId)).toEqual([[TEST_STRIPE.prices.pro.month, 1]]);
    const { tier } = await organizationOf(worker, tenant.cookie);
    expect(tier).toBe('pro');
  });

  it('is refused without a subscription, for the plan it is on, for one not sold, and while a bill is open', async () => {
    const none = await createTenant(`none-${stripeToken()}`, PASSWORD, { tier: 'free' });
    const unsubscribed = await as(worker, none.cookie, PREVIEW, 'POST', BUSINESS);
    expect(unsubscribed.status).toBe(HTTP_STATUS.CONFLICT);
    const { tenant } = await subscribedTenant(worker, PASSWORD);
    const same = await as(worker, tenant.cookie, PREVIEW, 'POST', {
      tier: 'pro',
      interval: 'month',
    });
    expect(same.status).toBe(HTTP_STATUS.CONFLICT);
    const unsold = await as(worker, tenant.cookie, PREVIEW, 'POST', {
      tier: 'business',
      interval: 'year',
    });
    expect(unsold.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const owing = await subscribedTenant(worker, PASSWORD, { status: 'past_due' });
    const refused = await as(worker, owing.tenant.cookie, PREVIEW, 'POST', BUSINESS);
    expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await refused.json()).toMatchObject({
      message: 'Pay the open bill first, with Manage billing; then change the plan',
    });
  });

  it('is an owner’s or admin’s, never a member’s', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 2 });
    const member = await createUser(env.DB, tenant.organizationId, {
      username: `member-${stripeToken()}`,
      email: '',
      role: 'user',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
    const cookie = await signInAs(member.username, PASSWORD);
    const looked = await as(worker, cookie, PREVIEW, 'POST', BUSINESS);
    expect(looked.status).toBe(HTTP_STATUS.FORBIDDEN);
    const moved = await confirm(cookie, await priced(tenant.cookie, BUSINESS));
    expect(moved.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await updatesOf(subscriptionId)).toEqual([]);
  });
});

describe('a cancellation made in the billing portal', () => {
  it('is shown as one from the date Stripe gives, and keeps the plan from being changed', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD);
    const periodEnd = nowSeconds() + 20 * SECONDS_PER_DAY;
    // The portal leaves `cancel_at_period_end` false, and names the moment instead.
    const canceled = subscriptionObject({
      id: subscriptionId,
      customer,
      periodEnd,
      cancelAt: periodEnd,
    });
    await seedSubscription(canceled);
    await deliver(worker, stripeEvent({ type: 'customer.subscription.updated', object: canceled }));
    const { billing } = await organizationOf(worker, tenant.cookie);
    expect(billing).toMatchObject({
      status: 'active',
      cancelAtPeriodEnd: true,
      periodEnd: isoAt(periodEnd),
    });
    const refused = await as(worker, tenant.cookie, PREVIEW, 'POST', BUSINESS);
    expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await refused.json()).toMatchObject({
      message:
        'This subscription is set to end. Reactivate it first, with Manage billing; then change the plan',
    });
  });
});

describe('a Price this server no longer sells', () => {
  it('still pays for its plan and its field seats, and is never offered again', async () => {
    const { tenant, subscriptionId } = await withFieldSeats(2, { quantity: 1 });
    const { pro, field } = TEST_STRIPE.prices;
    const repriced = billingWorker({
      STRIPE_PRICES: JSON.stringify({
        ...TEST_STRIPE.prices,
        pro: { month: 'price_pronew', year: pro.year, past: { month: [pro.month] } },
        field: { month: 'price_fieldnew', year: field.year, past: { month: [field.month] } },
      }),
    });
    const held = await heldSubscription(subscriptionId);
    await deliver(repriced, stripeEvent({ type: 'customer.subscription.updated', object: held }));
    const { tier, billing } = await organizationOf(repriced, tenant.cookie);
    expect(tier).toBe('pro');
    expect(billing).toMatchObject({ interval: 'month', paidSeats: 1, paidFieldSeats: 2 });
    // The plan it moves to is at today's Price; the field seats keep theirs.
    const change = await priced(tenant.cookie, BUSINESS, repriced);
    expect(change).toMatchObject({
      fieldSeats: 2,
      renewalAmount:
        TEST_STRIPE.amounts.price_businessmonth + 2 * TEST_STRIPE.amounts.price_fieldmonth,
    });
  });
});

describe('an account a manager adds beyond the paid seats', () => {
  it('shows the seat’s price first, then buys it and adds the account', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const account = {
      username: `second-${stripeToken()}`,
      email: '',
      role: 'user',
      password: PASSWORD,
    };
    const refused = await as(worker, tenant.cookie, '/api/users', 'POST', account);
    expect(refused.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const { error, seatPurchase } = await refused.json<{
      error: string;
      seatPurchase: { quantity: number; prorationDate: number };
    }>();
    expect(error).toBe(API_ERROR.SEAT_PURCHASE_REQUIRED);
    expect(seatPurchase.quantity).toBe(2);
    const addSeat = { prorationDate: seatPurchase.prorationDate };
    // A request that fails for another reason buys nothing.
    const taken = await as(worker, tenant.cookie, '/api/users', 'POST', {
      ...account,
      password: account.username,
      addSeat,
    });
    expect(taken.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await updatesOf(subscriptionId)).toEqual([]);
    const added = await as(worker, tenant.cookie, '/api/users', 'POST', { ...account, addSeat });
    expect(added.status).toBe(HTTP_STATUS.CREATED);
    expect(await itemsOf(subscriptionId)).toEqual([[TEST_STRIPE.prices.pro.month, 2]]);
  });

  it('buys the kind of seat a changed role takes, and gives the other back', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 2 });
    const member = await createUser(env.DB, tenant.organizationId, {
      username: `mover-${stripeToken()}`,
      email: '',
      role: 'user',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
    const path = `/api/users/${member.id}`;
    const refused = await as(worker, tenant.cookie, path, 'PATCH', { role: 'field' });
    expect(await errorCode(refused.clone())).toBe(API_ERROR.SEAT_PURCHASE_REQUIRED);
    const { seatPurchase } = await refused.json<{ seatPurchase: { prorationDate: number } }>();
    const moved = await as(worker, tenant.cookie, path, 'PATCH', {
      role: 'field',
      addSeat: { prorationDate: seatPurchase.prorationDate },
    });
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await itemsOf(subscriptionId)).toEqual([
      [TEST_STRIPE.prices.pro.month, 1],
      [TEST_STRIPE.prices.field.month, 1],
    ]);
  });
});
