// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  SESSION_COOKIE_NAME,
  STRIPE_API_VERSION,
  STRIPE_SIGNATURE_HEADER,
} from '../../shared/constants.ts';
import { stripeSignatureHeader } from '../../worker/billing/signature.ts';
import { nowSeconds } from '../../worker/db/time.ts';
import { TEST_STRIPE } from '../fixtures.ts';
import { identityWorker, type IdentityWorker } from '../identity.ts';
import { createTenant, type Tenant } from '../tenancy.ts';
import {
  type FakePrice,
  type FakeSubscription,
  STRIPE_HOST,
  type StripeRequest,
} from './fake-stripe.ts';
import type { Organization, PlanTier, SeatPurchase } from '../../shared/schemas/organization.ts';

// The Worker as the billing tests need it: the identity tests' Worker (sign-up,
// both providers, and mail on with a recorder) with billing on too — the test
// Stripe account's keys and Prices (test/fixtures.ts) — and Stripe answered by
// its test double. Signed webhook fixtures, a seeded subscription, and the
// requests the Worker made to Stripe are a call away.

const STRIPE_CONTROL = `https://${STRIPE_HOST}/_test`;
const WEBHOOK_PATH = '/api/billing/stripe';

/** The Worker with billing on, beside `overrides`. */
export function billingWorker(overrides: Readonly<Record<string, unknown>> = {}): IdentityWorker {
  return identityWorker({
    STRIPE_SECRET_KEY: TEST_STRIPE.secretKey,
    STRIPE_WEBHOOK_SECRET: TEST_STRIPE.webhookSecret,
    STRIPE_PRICES: JSON.stringify(TEST_STRIPE.prices),
    ...overrides,
  });
}

/** A per-test token for every Stripe id a test makes. */
export function stripeToken(): string {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 12);
}

export interface SubscriptionShape {
  readonly id: string;
  readonly customer: string;
  readonly status?: string;
  readonly price?: string;
  readonly quantity?: number;
  /** When it began; the start of this period unless a test makes it older. */
  readonly startDate?: number;
  readonly periodStart?: number;
  readonly periodEnd?: number;
  readonly cancelAtPeriodEnd?: boolean;
  /** The moment the subscription ends (Unix seconds), as the Billing Portal's cancellation says it. */
  readonly cancelAt?: number | null;
  readonly endedAt?: number | null;
  readonly trialEnd?: number | null;
  readonly organizationId?: string;
}

const MONTH_SECONDS = 30 * 24 * 60 * 60;

/** A Stripe subscription object, as the pinned API version answers it. */
export function subscriptionObject(shape: SubscriptionShape): FakeSubscription {
  const start = shape.periodStart ?? nowSeconds();
  return {
    id: shape.id,
    object: 'subscription',
    customer: shape.customer,
    status: shape.status ?? 'active',
    start_date: shape.startDate ?? start,
    cancel_at_period_end: shape.cancelAtPeriodEnd ?? false,
    cancel_at: shape.cancelAt ?? null,
    ended_at: shape.endedAt ?? null,
    trial_end: shape.trialEnd ?? null,
    metadata: shape.organizationId === undefined ? {} : { organization_id: shape.organizationId },
    items: {
      object: 'list',
      data: [
        {
          id: `si_${shape.id}`,
          quantity: shape.quantity ?? 1,
          price: { id: shape.price ?? TEST_STRIPE.prices.pro.month },
          current_period_start: start,
          current_period_end: shape.periodEnd ?? start + MONTH_SECONDS,
        },
      ],
    },
  };
}

/** Put a subscription into the double, as Stripe would hold it. */
export async function seedSubscription(subscription: FakeSubscription): Promise<void> {
  await fetch(`${STRIPE_CONTROL}/subscriptions`, {
    method: 'POST',
    body: JSON.stringify(subscription),
  });
}

/** Put a Price into the double, as Stripe would hold it. */
export async function seedPrice(price: FakePrice): Promise<void> {
  await fetch(`${STRIPE_CONTROL}/prices`, { method: 'POST', body: JSON.stringify(price) });
}

/** The subscription as the double holds it now. */
export async function heldSubscription(id: string): Promise<FakeSubscription> {
  const response = await fetch(`https://${STRIPE_HOST}/v1/subscriptions/${id}`, {
    headers: {
      Authorization: `Bearer ${TEST_STRIPE.secretKey}`,
      'Stripe-Version': STRIPE_API_VERSION,
    },
  });
  return await response.json<FakeSubscription>();
}

/** Have the double decline the customer's card. */
export async function declineCard(customer: string): Promise<void> {
  await fetch(`${STRIPE_CONTROL}/decline`, { method: 'POST', body: JSON.stringify({ customer }) });
}

/** The requests the Worker made to Stripe naming `match` in their path or form. */
export async function stripeRequests(match: string): Promise<StripeRequest[]> {
  const response = await fetch(`${STRIPE_CONTROL}/requests?match=${encodeURIComponent(match)}`);
  return await response.json<StripeRequest[]>();
}

export interface StripeEventShape {
  readonly id?: string;
  readonly type: string;
  readonly created?: number;
  readonly object: unknown;
}

/** A Stripe event, as its webhook carries it. */
export function stripeEvent(shape: StripeEventShape): Record<string, unknown> {
  return {
    id: shape.id ?? `evt_${stripeToken()}`,
    object: 'event',
    type: shape.type,
    created: shape.created ?? nowSeconds(),
    api_version: STRIPE_API_VERSION,
    livemode: false,
    data: { object: shape.object },
  };
}

export interface Delivery {
  /** The secret to sign with; the endpoint's unless a test forges one. */
  readonly secret?: string;
  /** The `t=` of the signature; now unless a test makes it stale. */
  readonly timestamp?: number;
  /** A body to send instead of the one signed: a tampered delivery. */
  readonly sent?: unknown;
  /** A header to send instead of the one made. */
  readonly header?: string;
}

/** A 402 `seat_purchase_required`: the seat's price, from Stripe's preview. */
export interface PurchaseRefusal {
  readonly error: string;
  readonly message: string;
  readonly seatPurchase: SeatPurchase;
}

/** The organization as a member of it reads it, through `worker`. */
export async function organizationOf(
  worker: IdentityWorker,
  cookie: string,
): Promise<Organization> {
  const response = await worker.call('/api/organization', {
    cookies: { [SESSION_COOKIE_NAME]: cookie },
  });
  const { organization } = await response.json<{ organization: Organization }>();
  return organization;
}

/** A signed-in request to `worker` as the holder of a session cookie. */
export async function as(
  worker: IdentityWorker,
  cookie: string,
  path: string,
  method = 'GET',
  json?: unknown,
): Promise<Response> {
  return await worker.call(path, {
    method,
    ...(json === undefined ? {} : { json }),
    cookies: { [SESSION_COOKIE_NAME]: cookie },
  });
}

export interface Subscribed {
  readonly tenant: Tenant;
  readonly customer: string;
  readonly subscriptionId: string;
}

export interface SubscribeOptions {
  readonly tier?: PlanTier;
  readonly price?: string;
  readonly quantity?: number;
  readonly status?: string;
  readonly trialEndsAt?: string;
  /** Stripe's own trial end (Unix seconds), for a subscription on its trial. */
  readonly trialEnd?: number;
}

/**
 * A new organization on a tier, subscribed the way Stripe tells it: the
 * subscription is seeded in the double, then Checkout's completion and the
 * subscription's creation are delivered as signed events.
 */
export async function subscribedTenant(
  worker: IdentityWorker,
  password: string,
  options: SubscribeOptions = {},
): Promise<Subscribed> {
  const token = stripeToken();
  const tenant = await createTenant(`paid-${token}`, password, {
    tier: options.tier ?? 'pro',
    ...(options.trialEndsAt === undefined ? {} : { trialEndsAt: options.trialEndsAt }),
  });
  const customer = `cus_${token}`;
  const subscriptionId = `sub_${token}`;
  const subscription = subscriptionObject({
    id: subscriptionId,
    customer,
    organizationId: tenant.organizationId,
    ...(options.price === undefined ? {} : { price: options.price }),
    ...(options.quantity === undefined ? {} : { quantity: options.quantity }),
    ...(options.status === undefined ? {} : { status: options.status }),
    ...(options.trialEnd === undefined ? {} : { trialEnd: options.trialEnd }),
  });
  await seedSubscription(subscription);
  const completed = await deliver(
    worker,
    stripeEvent({
      type: 'checkout.session.completed',
      object: {
        id: `cs_${token}`,
        object: 'checkout.session',
        mode: 'subscription',
        customer,
        subscription: subscriptionId,
        client_reference_id: tenant.organizationId,
      },
    }),
  );
  const createdEvent = await deliver(
    worker,
    stripeEvent({ type: 'customer.subscription.created', object: subscription }),
  );
  if (!completed.ok || !createdEvent.ok) {
    throw new Error(`subscribing failed: ${await completed.text()} ${await createdEvent.text()}`);
  }
  return { tenant, customer, subscriptionId };
}

/** Deliver an event to the webhook, signed as Stripe signs it. */
export async function deliver(
  worker: IdentityWorker,
  event: unknown,
  delivery: Delivery = {},
): Promise<Response> {
  const body = JSON.stringify(event);
  const header =
    delivery.header ??
    (await stripeSignatureHeader(
      delivery.secret ?? TEST_STRIPE.webhookSecret,
      delivery.timestamp ?? nowSeconds(),
      body,
    ));
  return await worker.call(WEBHOOK_PATH, {
    method: 'POST',
    json: delivery.sent ?? event,
    headers: {
      [STRIPE_SIGNATURE_HEADER]: header,
      // Stripe posts from its own servers: no Origin, no browser metadata.
      Origin: 'https://stripe.example',
    },
  });
}
