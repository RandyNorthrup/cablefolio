// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  SEAT_PREVIEW_MAX_AGE_SECONDS,
  TRIAL_SECONDS,
} from '../shared/constants.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import {
  as,
  billingWorker,
  declineCard,
  heldSubscription,
  organizationOf,
  type PurchaseRefusal,
  stripeRequests,
  subscribedTenant,
} from './billing/worker.ts';
import { TEST_STRIPE } from './fixtures.ts';
import { apiClient, login } from './helpers.ts';
import { freshAddress, freshStart, type IdentityWorker } from './identity.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { StripeRequest } from './billing/fake-stripe.ts';

// Staff seats on a subscription, through the real Worker and the Stripe test
// double: an invitation beyond the seats paid for first shows the prorated
// price of one more, from Stripe's preview, and buys nothing; confirming it
// with the moment it was priced at buys the seat at that price, once, then
// sends the invitation; a price shown too long ago is shown again instead of
// charged; a declined card buys nothing and sends nothing; the tier's own cap
// still holds; and an invitation revoked gives its seat back from the next
// renewal.

const PASSWORD = 'seats-phrase-2026-longer';

let worker: IdentityWorker;

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

async function invite(cookie: string, extra: Record<string, unknown> = {}): Promise<Response> {
  return await as(worker, cookie, '/api/invitations', 'POST', {
    email: freshAddress('seat'),
    role: 'user',
    ...extra,
  });
}

/** Ask to invite past the paid seats: the 402 carrying the price of one more. */
async function seatPrice(cookie: string): Promise<PurchaseRefusal> {
  const response = await invite(cookie);
  return await response.json<PurchaseRefusal>();
}

async function requestsOf(subscriptionId: string): Promise<StripeRequest[]> {
  return await stripeRequests(subscriptionId);
}

function firstOf(
  requests: readonly StripeRequest[],
  match: (request: StripeRequest) => boolean,
): StripeRequest | undefined {
  return requests.find((request) => match(request));
}

function lastOf(
  requests: readonly StripeRequest[],
  match: (request: StripeRequest) => boolean,
): StripeRequest | undefined {
  return requests.findLast((request) => match(request));
}

async function quantityOf(subscriptionId: string): Promise<number | undefined> {
  const subscription = await heldSubscription(subscriptionId);
  return subscription.items.data[0]?.quantity;
}

describe('a seat beyond the paid ones', () => {
  it('shows the prorated price first, buys nothing, and sends nothing', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const response = await invite(tenant.cookie);
    expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    const refusal = await response.json<PurchaseRefusal>();
    expect(refusal.error).toBe(API_ERROR.SEAT_PURCHASE_REQUIRED);
    expect(refusal.seatPurchase).toMatchObject({ currency: 'usd', quantity: 2, interval: 'month' });
    // A whole month's seat, prorated to the moment it was priced at.
    expect(refusal.seatPurchase.amountDue).toBeGreaterThan(0);
    expect(refusal.seatPurchase.amountDue).toBeLessThanOrEqual(TEST_STRIPE.amounts.price_promonth);
    expect(refusal.message).toContain('One more costs $');
    const preview = firstOf(
      await requestsOf(subscriptionId),
      (request) => request.path === '/v1/invoices/create_preview',
    );
    expect(preview?.form).toMatchObject({
      'subscription_details[items][0][quantity]': '2',
      'subscription_details[proration_behavior]': 'always_invoice',
      'subscription_details[proration_date]': String(refusal.seatPurchase.prorationDate),
    });
    expect(await quantityOf(subscriptionId)).toBe(1);
    expect(worker.mails).toHaveLength(0);
  });

  it('buys the seat at the price shown, once, then sends the invitation', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const priced = await seatPrice(tenant.cookie);
    const { prorationDate } = priced.seatPurchase;
    const bought = await invite(tenant.cookie, { addSeat: { prorationDate } });
    expect(bought.status).toBe(HTTP_STATUS.CREATED);
    expect(worker.mails).toHaveLength(1);
    expect(await quantityOf(subscriptionId)).toBe(2);
    const update = firstOf(
      await requestsOf(subscriptionId),
      (request) =>
        request.path === `/v1/subscriptions/${subscriptionId}` && request.method === 'POST',
    );
    expect(update?.form).toMatchObject({
      'items[0][quantity]': '2',
      proration_behavior: 'always_invoice',
      proration_date: String(prorationDate),
      payment_behavior: 'error_if_incomplete',
    });
    expect(update?.idempotencyKey).toBe(
      `seats-${tenant.organizationId}-2-${String(prorationDate)}`,
    );
    const { seats, billing } = await organizationOf(worker, tenant.cookie);
    expect(seats).toMatchObject({ used: 2, cap: 2 });
    expect(billing.paidSeats).toBe(2);
    const { events } = await apiClient(tenant.cookie)<{ events: AuditEvent[] }>(
      '/api/audit?action=billing_seats_changed',
    );
    expect(events[0]?.detail).toBe('1 → 2 paid seats, charged now for the rest of the period');
  });

  it('prices again rather than charge a preview that is too old, or dated ahead', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    for (const prorationDate of [
      nowSeconds() - SEAT_PREVIEW_MAX_AGE_SECONDS - 1,
      nowSeconds() + SEAT_PREVIEW_MAX_AGE_SECONDS,
    ]) {
      const response = await invite(tenant.cookie, { addSeat: { prorationDate } });
      expect(response.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
      const refusal = await response.json<PurchaseRefusal>();
      expect(refusal.message).toContain('The price shown is out of date');
      expect(refusal.seatPurchase.prorationDate).not.toBe(prorationDate);
    }
    expect(await quantityOf(subscriptionId)).toBe(1);
    expect(worker.mails).toHaveLength(0);
  });

  it('leaves buying to a signed-in manager: a token is refused with or without a price confirmed', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const { secret } = await tenant.api<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'seat script', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const bearer = { Authorization: `Bearer ${secret}` };
    for (const confirmation of [{}, { addSeat: { prorationDate: nowSeconds() } }]) {
      const refused = await worker.call('/api/invitations', {
        method: 'POST',
        json: { email: freshAddress('scripted'), role: 'user', ...confirmation },
        headers: bearer,
      });
      expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
      expect(await refused.json()).toMatchObject({ error: API_ERROR.TOKEN_NOT_ALLOWED });
    }
    expect(await quantityOf(subscriptionId)).toBe(1);
  });

  it('buys nothing and sends nothing when the card is declined', async () => {
    const { tenant, customer, subscriptionId } = await subscribedTenant(worker, PASSWORD, {
      quantity: 1,
    });
    await declineCard(customer);
    const priced = await seatPrice(tenant.cookie);
    const response = await invite(tenant.cookie, {
      addSeat: { prorationDate: priced.seatPurchase.prorationDate },
    });
    expect(response.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    expect(await response.json()).toMatchObject({
      error: API_ERROR.BILLING_UNAVAILABLE,
      message: 'Stripe refused: Your card was declined.',
    });
    expect(await quantityOf(subscriptionId)).toBe(1);
    expect(worker.mails).toHaveLength(0);
  });

  it('offers a paid organization any number of staff seats, and holds a trial to its trial cap', async () => {
    // Starter once stopped at three staff seats; a paid plan now takes any number, so the
    // fourth is offered for purchase like the second.
    const starter = await subscribedTenant(worker, PASSWORD, {
      tier: 'starter',
      price: TEST_STRIPE.prices.starter.month,
      quantity: 3,
    });
    for (let seat = 0; seat < 2; seat += 1) {
      const sent = await invite(starter.tenant.cookie);
      expect(sent.status).toBe(HTTP_STATUS.CREATED);
    }
    const { seats: filled } = await organizationOf(worker, starter.tenant.cookie);
    expect(filled).toMatchObject({ used: 3, cap: 3, max: null });
    const fourth = await seatPrice(starter.tenant.cookie);
    expect(fourth).toMatchObject({ error: API_ERROR.SEAT_PURCHASE_REQUIRED });
    expect(fourth.seatPurchase).toMatchObject({ kind: 'staff', quantity: 4 });
    // On a trial the trial's cap holds: one more is offered free up to it.
    const trial = await subscribedTenant(worker, PASSWORD, {
      quantity: 1,
      status: 'trialing',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const { seats } = await organizationOf(worker, trial.tenant.cookie);
    expect(seats).toMatchObject({ cap: 1, max: 5 });
    const offered = await seatPrice(trial.tenant.cookie);
    expect(offered.seatPurchase).toMatchObject({ amountDue: 0, quantity: 2 });
  });

  it('gives a revoked invitation’s seat back from the next renewal, with no credit', async () => {
    const { tenant, subscriptionId } = await subscribedTenant(worker, PASSWORD, { quantity: 1 });
    const priced = await seatPrice(tenant.cookie);
    const bought = await invite(tenant.cookie, {
      addSeat: { prorationDate: priced.seatPurchase.prorationDate },
    });
    const { invitation } = await bought.json<{ invitation: { id: string } }>();
    const revoked = await as(worker, tenant.cookie, `/api/invitations/${invitation.id}`, 'DELETE');
    expect(revoked.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await quantityOf(subscriptionId)).toBe(1);
    const release = lastOf(
      await requestsOf(subscriptionId),
      (request) =>
        request.path === `/v1/subscriptions/${subscriptionId}` && request.method === 'POST',
    );
    expect(release?.form).toMatchObject({ 'items[0][quantity]': '1', proration_behavior: 'none' });
    const stored = await env.DB.prepare('SELECT paid_seats FROM organizations WHERE id = ?1')
      .bind(tenant.organizationId)
      .first<{ paid_seats: number }>();
    expect(stored?.paid_seats).toBe(1);
  });
});
