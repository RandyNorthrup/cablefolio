// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  HTTP_STATUS,
  STRIPE_API_VERSION,
  STRIPE_CHECKOUT_MIN_TRIAL_SECONDS,
} from '../../shared/constants.ts';
import { TEST_STRIPE } from '../fixtures.ts';

// The Stripe test double: the six Stripe endpoints billing calls, answered in
// Node on the test Worker's outbound service (test/fake-outbound.ts), so
// Checkout, the portal, the plans' prices, a seat's price, buying it, and the
// nightly reconciliation run end to end through the real Worker without the
// network or a Stripe account. It holds the subscriptions a test seeds and
// changes them as Stripe would, and the fixtures' Prices and any a test seeds;
// it refuses any key but the test one and any API version but the one the
// Worker pins, and a Checkout Session Stripe would refuse: a `trial_end` less
// than 48 hours ahead, a `trial_period_days` below one, an `expires_at` outside
// half an hour to a day, words about the terms without the consent they are for;
// and a portal opened to cancel a subscription that is not the customer's or is
// already ending. Its prorations are worked out the way Stripe's are:
// the seats added, times the Price's amount, times the share of the period left
// at the proration moment; an item moved to another Price is charged the
// difference, and one moved to a Price of another interval starts a new period
// at that moment, less what was left of the old one. A subscription may hold a
// second item (the field seats): a change names an item by its id, adds one by
// its Price, or takes one off with `deleted`, as Stripe's `items[]` does.
//
// Control paths on the same host, for the tests only (a test's own fetch goes
// through the outbound service too):
//   POST /_test/subscriptions   seed or replace a subscription (JSON)
//   POST /_test/prices          seed or replace a Price (JSON)
//   POST /_test/decline         {customer}: that customer's card is declined
//   GET  /_test/requests?match= the requests whose path or form names `match`
// Every id a test makes carries a per-test token, so tests that share this
// process never read one another's.

export const STRIPE_HOST = 'api.stripe.com';
const CONTROL_PREFIX = '/_test/';

interface SubscriptionItem {
  id: string;
  quantity: number;
  price: { id: string };
  current_period_start: number;
  current_period_end: number;
}

/** A subscription as the pinned API version answers it, with the fields billing reads. */
export interface FakeSubscription {
  id: string;
  object: 'subscription';
  customer: string;
  status: string;
  start_date: number;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  ended_at: number | null;
  trial_end: number | null;
  metadata: Record<string, string>;
  items: { object: 'list'; data: SubscriptionItem[] };
}

/** A Price as the pinned API version answers it, with the fields billing reads. */
export interface FakePrice {
  id: string;
  object: 'price';
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
}

/** One request the Worker made, its form body decoded. */
export interface StripeRequest {
  readonly method: string;
  readonly path: string;
  readonly form: Readonly<Record<string, string>>;
  readonly idempotencyKey: string | null;
}

const subscriptions = new Map<string, FakeSubscription>();
/** The fixtures' Prices, each a flat amount a seat recurring once each of its interval. */
const prices = new Map<string, FakePrice>(
  Object.values(TEST_STRIPE.prices).flatMap((byInterval) =>
    Object.entries(byInterval).map(([interval, id]): [string, FakePrice] => [
      id,
      {
        id,
        object: 'price',
        currency: 'usd',
        unit_amount: amountOf(id),
        recurring: { interval, interval_count: 1 },
      },
    ]),
  ),
);
const declined = new Set<string>();
const requests: StripeRequest[] = [];
const replies = new Map<string, unknown>();
let sequence = 0;

function next(prefix: string): string {
  sequence += 1;
  return `${prefix}_${String(sequence)}`;
}

/** Stripe's bounds on a Checkout Session's life: half an hour to a day. */
const CHECKOUT_MIN_LIFE_SECONDS = 30 * 60;
const CHECKOUT_MAX_LIFE_SECONDS = 24 * 60 * 60;
const MS_PER_SECOND = 1000;
/** The most Stripe takes in one of a Checkout Session's own texts. */
const CUSTOM_TEXT_MAX_LENGTH = 1200;

function failure(status: number, code: string, message: string): Response {
  return Response.json({ error: { type: 'invalid_request_error', code, message } }, { status });
}

/** The Price's amount a seat a period, from the fixtures. */
function amountOf(priceId: string): number | null {
  const amounts: Readonly<Record<string, number>> = TEST_STRIPE.amounts;
  return amounts[priceId] ?? null;
}

/** What Stripe would refuse in a Checkout Session's trial, life, and words, or null when it takes them. */
function checkoutRefusal(form: Readonly<Record<string, string>>): string | null {
  const now = Math.floor(Date.now() / MS_PER_SECOND);
  const trialEnd = form['subscription_data[trial_end]'];
  if (trialEnd !== undefined && Number(trialEnd) < now + STRIPE_CHECKOUT_MIN_TRIAL_SECONDS) {
    return 'subscription_data[trial_end] has to be at least 48 hours in the future';
  }
  const trialDays = form['subscription_data[trial_period_days]'];
  if (trialDays !== undefined && !(Number(trialDays) >= 1)) {
    return 'subscription_data[trial_period_days] has to be at least 1';
  }
  const message = form['custom_text[terms_of_service_acceptance][message]'];
  if (
    message !== undefined &&
    (message.length > CUSTOM_TEXT_MAX_LENGTH ||
      form['consent_collection[terms_of_service]'] !== 'required')
  ) {
    return 'custom_text[terms_of_service_acceptance] needs the consent, and at most 1200 characters';
  }
  const expiresAt = form['expires_at'];
  if (
    expiresAt !== undefined &&
    (Number(expiresAt) < now + CHECKOUT_MIN_LIFE_SECONDS ||
      Number(expiresAt) > now + CHECKOUT_MAX_LIFE_SECONDS)
  ) {
    return 'expires_at must be between 30 minutes and 24 hours from now';
  }
  return null;
}

/** One entry of a change's `items[]`, as the form carries it under `prefix`. */
interface ItemChange {
  readonly id: string | undefined;
  readonly price: string | undefined;
  readonly quantity: number;
  readonly deleted: boolean;
}

function itemChanges(form: Readonly<Record<string, string>>, list: string): ItemChange[] {
  const changes: ItemChange[] = [];
  const named = (index: number, field: string) => form[`${list}[${String(index)}][${field}]`];
  for (let index = 0; named(index, 'id') ?? named(index, 'price'); index += 1) {
    changes.push({
      id: named(index, 'id'),
      price: named(index, 'price'),
      quantity: Number(named(index, 'quantity') ?? '0'),
      deleted: named(index, 'deleted') === 'true',
    });
  }
  return changes;
}

/**
 * The item a change is to: the one its id names, undefined for a new one
 * (named by its Price), or null for an id the subscription does not have.
 */
function changedItem(
  subscription: FakeSubscription,
  change: ItemChange,
): SubscriptionItem | undefined | null {
  if (change.id === undefined) {
    return undefined;
  }
  return subscription.items.data.find((item) => item.id === change.id) ?? null;
}

/** Whether a change can be made: its item is there, its Price known, its quantity whole. */
function changeable(subscription: FakeSubscription, change: ItemChange): boolean {
  return (
    Number.isInteger(change.quantity) &&
    changedItem(subscription, change) !== null &&
    (change.price === undefined ? change.id !== undefined : amountOf(change.price) !== null)
  );
}

const PERIOD_SECONDS: Readonly<Record<string, number>> = {
  month: 30 * 24 * 60 * 60,
  year: 365 * 24 * 60 * 60,
};

function intervalOf(priceId: string): string {
  return prices.get(priceId)?.recurring?.interval ?? 'month';
}

/** The length of the new period a change starts, or null when the interval stays as it is. */
function newPeriod(subscription: FakeSubscription, changes: readonly ItemChange[]): number | null {
  const held = subscription.items.data[0]?.price.id ?? '';
  const moved = changes.find(
    (change) => change.price !== undefined && intervalOf(change.price) !== intervalOf(held),
  );
  return moved?.price === undefined ? null : (PERIOD_SECONDS[intervalOf(moved.price)] ?? null);
}

/** What a change comes to now, as Stripe prorates: below zero where it leaves a credit. */
function proration(
  subscription: FakeSubscription,
  changes: readonly ItemChange[],
  at: number,
): number {
  const [first] = subscription.items.data;
  if (first === undefined || subscription.status === 'trialing') {
    return 0;
  }
  const left =
    Math.max(0, first.current_period_end - at) /
    (first.current_period_end - first.current_period_start);
  const ahead = newPeriod(subscription, changes) === null ? left : 1;
  let total = 0;
  for (const change of changes) {
    const item = changedItem(subscription, change) ?? undefined;
    const before = (item?.quantity ?? 0) * (amountOf(item?.price.id ?? '') ?? 0);
    const amount = amountOf(change.price ?? item?.price.id ?? '') ?? 0;
    total += (change.deleted ? 0 : change.quantity * amount) * ahead - before * left;
  }
  return Math.round(total);
}

/** Make a change to a subscription's items, and start its new period where it has one. */
function applyChanges(
  subscription: FakeSubscription,
  changes: readonly ItemChange[],
  at: number,
): void {
  const [first] = subscription.items.data;
  const period = newPeriod(subscription, changes);
  for (const change of changes) {
    const item = changedItem(subscription, change) ?? undefined;
    if (item === undefined) {
      subscription.items.data.push({
        id: `si_${subscription.id}_${next('item')}`,
        quantity: change.quantity,
        price: { id: change.price ?? '' },
        current_period_start: first?.current_period_start ?? at,
        current_period_end: first?.current_period_end ?? at,
      });
    } else if (change.deleted) {
      subscription.items.data = subscription.items.data.filter((entry) => entry.id !== item.id);
    } else {
      item.quantity = change.quantity;
      item.price = { id: change.price ?? item.price.id };
    }
  }
  if (period !== null && subscription.status !== 'trialing') {
    for (const item of subscription.items.data) {
      item.current_period_start = at;
      item.current_period_end = at + period;
    }
  }
}

async function control(request: Request, url: URL): Promise<Response> {
  if (url.pathname === `${CONTROL_PREFIX}subscriptions` && request.method === 'POST') {
    const subscription = JSON.parse(await request.text()) as FakeSubscription;
    subscriptions.set(subscription.id, subscription);
    return Response.json(subscription);
  }
  if (url.pathname === `${CONTROL_PREFIX}prices` && request.method === 'POST') {
    const price = JSON.parse(await request.text()) as FakePrice;
    prices.set(price.id, price);
    return Response.json(price);
  }
  if (url.pathname === `${CONTROL_PREFIX}decline` && request.method === 'POST') {
    const { customer } = JSON.parse(await request.text()) as { customer: string };
    declined.add(customer);
    return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
  }
  if (url.pathname === `${CONTROL_PREFIX}requests`) {
    const match = url.searchParams.get('match') ?? '';
    return Response.json(
      requests.filter(
        (entry) => entry.path.includes(match) || Object.values(entry.form).includes(match),
      ),
    );
  }
  return new Response('no such control', { status: HTTP_STATUS.NOT_FOUND });
}

function checkoutSession(form: Readonly<Record<string, string>>): Response {
  const price = form['line_items[0][price]'] ?? '';
  const second = form['line_items[1][price]'];
  if (
    form['mode'] !== 'subscription' ||
    amountOf(price) === null ||
    (second !== undefined && amountOf(second) === null)
  ) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'parameter_invalid', 'No such price');
  }
  if (form['success_url'] === undefined || form['cancel_url'] === undefined) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'parameter_missing', 'Missing return URLs');
  }
  const refusal = checkoutRefusal(form);
  if (refusal !== null) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'parameter_invalid', refusal);
  }
  const id = next('cs_test');
  return Response.json({
    id,
    object: 'checkout.session',
    url: `https://checkout.stripe.com/c/pay/${id}`,
  });
}

function portalSession(form: Readonly<Record<string, string>>): Response {
  if (form['customer'] === undefined || form['return_url'] === undefined) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'parameter_missing', 'Missing customer');
  }
  const canceled = form['flow_data[subscription_cancel][subscription]'];
  if (form['flow_data[type]'] !== undefined) {
    const subscription = subscriptions.get(canceled ?? '');
    if (subscription?.customer !== form['customer']) {
      return failure(HTTP_STATUS.BAD_REQUEST, 'resource_missing', 'No such subscription');
    }
    if (subscription.cancel_at_period_end || subscription.cancel_at !== null) {
      return failure(HTTP_STATUS.BAD_REQUEST, 'parameter_invalid', 'Already set to cancel');
    }
  }
  const id = next('bps_test');
  return Response.json({
    id,
    object: 'billing_portal.session',
    url: `https://billing.stripe.com/p/session/${id}`,
  });
}

function preview(form: Readonly<Record<string, string>>): Response {
  const subscription = subscriptions.get(form['subscription'] ?? '');
  const changes = itemChanges(form, 'subscription_details[items]');
  const at = Number(form['subscription_details[proration_date]']);
  if (
    subscription === undefined ||
    changes.length === 0 ||
    !Number.isInteger(at) ||
    !changes.every((change) => changeable(subscription, change))
  ) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'resource_missing', 'No such subscription');
  }
  const total = proration(subscription, changes, at);
  return Response.json({
    object: 'invoice',
    amount_due: Math.max(0, total),
    total,
    currency: 'usd',
  });
}

function update(id: string, form: Readonly<Record<string, string>>): Response {
  const subscription = subscriptions.get(id);
  const changes = itemChanges(form, 'items');
  if (
    subscription === undefined ||
    changes.length === 0 ||
    !changes.every((change) => changeable(subscription, change))
  ) {
    return failure(HTTP_STATUS.NOT_FOUND, 'resource_missing', 'No such subscription item');
  }
  const at = Number(form['proration_date'] ?? Math.floor(Date.now() / MS_PER_SECOND));
  const charge =
    form['proration_behavior'] === 'always_invoice' ? proration(subscription, changes, at) : 0;
  if (charge > 0 && declined.has(subscription.customer)) {
    return failure(HTTP_STATUS.PAYMENT_REQUIRED, 'card_declined', 'Your card was declined.');
  }
  applyChanges(subscription, changes, at);
  return Response.json(subscription);
}

function api(request: Request, url: URL, form: Readonly<Record<string, string>>): Response {
  const subscriptionPath = /^\/v1\/subscriptions\/(?<id>[^/]+)$/u.exec(url.pathname);
  const pricePath = /^\/v1\/prices\/(?<id>[^/]+)$/u.exec(url.pathname);
  if (pricePath !== null && request.method === 'GET') {
    const price = prices.get(decodeURIComponent(pricePath.groups?.['id'] ?? ''));
    return price === undefined
      ? failure(HTTP_STATUS.NOT_FOUND, 'resource_missing', 'No such price')
      : Response.json(price);
  }
  if (request.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
    return checkoutSession(form);
  }
  if (request.method === 'POST' && url.pathname === '/v1/billing_portal/sessions') {
    return portalSession(form);
  }
  if (request.method === 'POST' && url.pathname === '/v1/invoices/create_preview') {
    return preview(form);
  }
  const id = decodeURIComponent(subscriptionPath?.groups?.['id'] ?? '');
  if (subscriptionPath !== null && request.method === 'GET') {
    const subscription = subscriptions.get(id);
    return subscription === undefined
      ? failure(HTTP_STATUS.NOT_FOUND, 'resource_missing', 'No such subscription')
      : Response.json(subscription);
  }
  if (subscriptionPath !== null && request.method === 'POST') {
    return update(id, form);
  }
  return failure(HTTP_STATUS.NOT_FOUND, 'resource_missing', 'Unrecognized request URL');
}

export async function fakeStripe(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(CONTROL_PREFIX)) {
    return await control(request, url);
  }
  if (request.headers.get('Authorization') !== `Bearer ${TEST_STRIPE.secretKey}`) {
    return failure(HTTP_STATUS.UNAUTHORIZED, 'api_key_invalid', 'Invalid API Key provided');
  }
  if (request.headers.get('Stripe-Version') !== STRIPE_API_VERSION) {
    return failure(HTTP_STATUS.BAD_REQUEST, 'api_version_invalid', 'Unpinned API version');
  }
  const form = Object.fromEntries(new URLSearchParams(await request.text()));
  const idempotencyKey = request.headers.get('Idempotency-Key');
  requests.push({ method: request.method, path: url.pathname, form, idempotencyKey });
  if (idempotencyKey !== null && replies.has(idempotencyKey)) {
    return Response.json(replies.get(idempotencyKey));
  }
  const response = api(request, url, form);
  if (idempotencyKey !== null && response.ok) {
    replies.set(idempotencyKey, await response.clone().json());
  }
  return response;
}
