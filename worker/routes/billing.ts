// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  API_ERROR,
  BILLING_INTERVALS,
  BILLING_TRIAL_CHECKOUT_SECONDS,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  SEAT_PREVIEW_MAX_AGE_SECONDS,
  STRIPE_CHECKOUT_MIN_TRIAL_SECONDS,
  STRIPE_ID_MAX_LENGTH,
  STRIPE_PRICE_CACHE_SECONDS,
  STRIPE_SIGNATURE_HEADER,
} from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { formatMoney } from '../../shared/number-format.ts';
import { planMatrix } from '../../shared/plan-matrix.ts';
import { plural } from '../../shared/plural.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  BILLING_INTERVAL_LABELS,
  type BillingCheckout,
  billingCheckoutSchema,
  type BillingInterval,
  billingPortalSchema,
  type FieldPrice,
  type PaidPlanTier,
  type PlanCatalog,
  type PlanChange,
  type PlanChangeInput,
  planChangeInputSchema,
  PLAN_TIER_LABELS,
  type PlanPrice,
  type SeatKind,
  seatNeededSentence,
  seatsBilledPhrase,
  type SeatPurchase,
  type SubscriptionStatus,
  type TierConfig,
  TRIAL_PLAN_TIER,
} from '../../shared/schemas/organization.ts';
import { verifyStripeSignature } from '../billing/signature.ts';
import {
  driftBetween,
  fieldPriceOf,
  offersOf,
  priceOf,
  subscriptionItems,
  type SubscriptionState,
  stateFromSubscription,
  subscriptionGoverns,
  renewalToRemindOf,
} from '../billing/state.ts';
import {
  type CheckoutParams,
  type FormParams,
  type StripeClient,
  stripeClient,
  StripeFailure,
  type StripePrice,
  type StripeSubscription,
  stripeSubscriptionSchema,
} from '../billing/stripe.ts';
import { recordAuditEvent } from '../db/audit.ts';
import {
  checkoutLinkStatement,
  extendTrial,
  getOrganization,
  type OrganizationRecord,
  organizationOfStripe,
  setBillingOrigin,
  setRenewalReminded,
  subscriptionStatement,
} from '../db/organizations.ts';
import {
  type StripeEventOutcome,
  type StripeEventRecord,
  stripeEventSeen,
  stripeEventStatement,
} from '../db/stripe-events.ts';
import { isoAt, nowSeconds } from '../db/time.ts';
import { listConfirmedManagerEmails } from '../db/users.ts';
import { sendToEach } from '../email/send.ts';
import { renewalReminderMail } from '../email/templates.ts';
import { AppError, conflict, forbidden, invalid } from '../http/errors.ts';
import {
  organizationView,
  paysForSeats,
  seatCheck,
  seatsUsed,
  trialExtendsTo,
} from '../http/plan.ts';
import { parseJsonBody, parseOptionalJsonBody, readRequestBytes } from '../http/validate.ts';
import { tWorker } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { audit, auditAs } from './audit.ts';
import type { AddSeat } from '../../shared/schemas/common.ts';
import type { TermsConfig } from '../../shared/schemas/terms.ts';
import type { AppEnv } from '../app-env.ts';
import type { AppConfig, BillingConfig } from '../env.ts';
import type { Context } from 'hono';

// Billing through Stripe:
//   POST /api/billing/stripe                         Stripe's webhook: public, before CSRF and the session
//   POST /api/organization/billing/checkout          an owner or admin is sent to Checkout to subscribe
//   POST /api/organization/billing/portal            … or to the Billing Portal to manage the subscription, or straight to canceling it
//   POST /api/organization/billing/plan/preview      what moving to another plan, or way to pay, costs now and at renewal
//   POST /api/organization/billing/plan              … and the move itself, at the price that was shown
//   GET  /api/organization/billing/prices            what a seat of each plan (and a field seat) costs, from Stripe
//   GET  /api/organization/billing/plans             every plan and the published policies, from PLAN_TIERS and PLAN_POLICY
//   POST /api/organization/billing/trial-extension   the trial's one extension, before subscribing
// and, for the rest of the Worker: the price of one more staff or field seat
// and buying it (an invitation or an account beyond the paid seats,
// worker/routes/invitations.ts and users.ts), giving seats back when someone
// leaves, and the nightly reconciliation the cron runs. A field seat is a second item on the
// subscription, on the field seat's Price for the subscription's interval, with
// its own quantity; it is added the first time one is bought and taken off when
// the last is given back. The Billing Portal cannot move a subscription with two
// items to another plan, so the app makes that change itself, for every
// subscription alike.
//
// The organization's subscription is written only from Stripe: its webhook
// events, each verified by its signature (worker/billing/signature.ts), once
// per event id, never rolled back by an older one; Stripe's own answers to the
// Worker's authenticated calls (a seat bought, a seat given back); and the
// nightly reading of each live subscription. Nothing a member sends writes it.
// Checkout and the portal are Stripe's pages: the app asks for a session with
// `fetch` and sends the browser there with `location.assign`, so no Stripe
// script, frame, or form ever runs here and the CSP is unchanged.

export const billingWebhookRoutes = new Hono<AppEnv>();
export const billingRoutes = new Hono<AppEnv>();

/** The events billing reads; any other is acknowledged and ignored. */
const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);
const INVOICE_EVENTS = new Set(['invoice.paid', 'invoice.payment_failed']);
const CHECKOUT_COMPLETED = 'checkout.session.completed';
/** A subscription's statuses from which it is over: the next one may take its place. */
const ENDED: ReadonlySet<SubscriptionStatus | null> = new Set([
  null,
  'canceled',
  'incomplete_expired',
]);

const stripeIdSchema = z.string().check(z.minLength(1), z.maxLength(STRIPE_ID_MAX_LENGTH));
const eventSchema = z.object({
  id: stripeIdSchema,
  type: stripeIdSchema,
  created: z.int().check(z.nonnegative()),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
type StripeEvent = z.infer<typeof eventSchema>;
const checkoutSessionSchema = z.object({
  mode: z.string(),
  customer: z.nullable(z.string()),
  subscription: z.nullable(z.string()),
  client_reference_id: z.nullable(z.string()),
});
const invoiceSchema = z.object({
  customer: z.nullable(z.string()),
  amount_due: z.int(),
  amount_paid: z.int(),
  currency: z.string(),
});

/** The app itself, under the deployment's name, as the actor of what Stripe told it. */
function stripeActor(c: Context<AppEnv>): { readonly id: null; readonly username: string } {
  return { id: null, username: c.env.APP_NAME };
}

function unavailable(message: string): AppError {
  return new AppError(HTTP_STATUS.SERVICE_UNAVAILABLE, API_ERROR.BILLING_UNAVAILABLE, message);
}

/** The billing configuration, or 503: billing is not set up on this server. */
function billingOf(config: AppConfig): BillingConfig {
  if (config.billing === null) {
    throw unavailable('Billing is not set up on this server');
  }
  return config.billing;
}

/** The client billing reaches Stripe with: the global `fetch`, which the tests' outbound service answers. */
function stripeOf(billing: BillingConfig): StripeClient {
  return stripeClient({ secretKey: billing.secretKey });
}

/** Run a Stripe call; a refusal or no answer is a 502 that says so, Stripe's own words for a refusal. */
async function atStripe<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    logEvent({
      level: 'warn',
      event: 'billing',
      message: 'Stripe call failed',
      detail: error instanceof Error ? error.message : 'unknown',
    });
    throw new AppError(
      HTTP_STATUS.BAD_GATEWAY,
      API_ERROR.BILLING_UNAVAILABLE,
      error instanceof StripeFailure
        ? `Stripe refused: ${error.message}`
        : 'Stripe could not be reached; try again in a moment',
    );
  }
}

function manager(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (!canManageUsers(user.role) || user.clientScope !== null) {
    throw forbidden('Only the owner, or an admin not limited to one client, manages billing');
  }
}

async function current(c: Context<AppEnv>): Promise<OrganizationRecord> {
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (organization === null) {
    throw new Error(`The session's organization ${c.get('organizationId')} is gone`);
  }
  return organization;
}

/** "Pro yearly, 4 seats, active": an audit row's words for a subscription. */
function describeState(state: SubscriptionState): string {
  const tier = state.tier === null ? 'no tier' : PLAN_TIER_LABELS[state.tier];
  const interval =
    state.interval === null ? '' : ` ${midSentence(BILLING_INTERVAL_LABELS[state.interval])}`;
  const seats = state.paidSeats === null ? '' : `, ${plural(state.paidSeats, 'seat', 'seats')}`;
  const ending = state.cancelAtPeriodEnd ? ', ends at the period’s end' : '';
  return `${tier}${interval}${seats}, ${state.status ?? 'no status'}${ending}`;
}

// --- The webhook ------------------------------------------------------------

/** Record an event as answered, with nothing else written; what became of it is `outcome`. */
async function recordOnly(
  db: D1Database,
  event: StripeEventRecord,
  organizationId: string | null,
  outcome: StripeEventOutcome,
): Promise<StripeEventOutcome> {
  await db.batch([stripeEventStatement(db, event, organizationId, outcome)]);
  return outcome;
}

/** A webhook object read through its schema; one billing cannot read is a 400, never half-applied. */
function objectOf<T>(event: StripeEvent, schema: z.ZodMiniType<T>): T {
  const parsed = z.safeParse(schema, event.data.object);
  if (!parsed.success) {
    throw invalid(`The ${event.type} event's object could not be read`);
  }
  return parsed.data;
}

/** Whether an organization can be billed: it exists and is not the installation's own. */
function billable(organization: OrganizationRecord | null): organization is OrganizationRecord {
  return organization !== null && organization.id !== DEFAULT_ORGANIZATION_ID;
}

/**
 * The organization a subscription is for: the one holding it or its customer,
 * else the one its metadata names, provided that one has no other customer (a
 * customer never moves between organizations).
 */
async function subscriptionOrganization(
  db: D1Database,
  subscription: StripeSubscription,
): Promise<OrganizationRecord | null> {
  const known = await organizationOfStripe(db, subscription.id, subscription.customer);
  if (known !== null) {
    return known;
  }
  const named = subscription.metadata['organization_id'];
  const organization = named === undefined ? null : await getOrganization(db, named);
  return organization?.stripeCustomerId === null ? organization : null;
}

/**
 * A subscription created, changed, or ended. An event older than what the
 * organization already holds is recorded as stale and changes nothing: the
 * statement writes only over an older stamp, in the same batch that records the
 * event, so the line holds however two deliveries race. An event for a
 * subscription the organization has moved on from, while its own is still live,
 * is ignored.
 */
async function applySubscription(
  c: Context<AppEnv>,
  billing: BillingConfig,
  event: StripeEvent,
): Promise<StripeEventOutcome> {
  const db = c.env.DB;
  const subscription = objectOf(event, stripeSubscriptionSchema);
  const organization = await subscriptionOrganization(db, subscription);
  if (!billable(organization)) {
    return await recordOnly(db, event, null, 'ignored');
  }
  if (
    organization.stripeSubscriptionId !== null &&
    organization.stripeSubscriptionId !== subscription.id &&
    !ENDED.has(organization.status)
  ) {
    return await recordOnly(db, event, organization.id, 'ignored');
  }
  const state = stateFromSubscription(subscription, billing.prices, organization, event.created);
  const [written] = await db.batch([
    subscriptionStatement(db, organization.id, state, event.created),
    stripeEventStatement(db, event, organization.id, 'applied'),
  ]);
  if ((written?.meta.changes ?? 0) === 0) {
    await db
      .prepare("UPDATE stripe_events SET outcome = 'stale' WHERE id = ?1")
      .bind(event.id)
      .run();
    return 'stale';
  }
  await auditAs(
    c,
    stripeActor(c),
    'billing_subscription_updated',
    { detail: describeState(state) },
    organization.id,
  );
  return 'applied';
}

/** Checkout completed: its customer and subscription are filed under the organization that started it. */
async function applyCheckout(c: Context<AppEnv>, event: StripeEvent): Promise<StripeEventOutcome> {
  const db = c.env.DB;
  const session = objectOf(event, checkoutSessionSchema);
  const organization =
    session.client_reference_id === null
      ? null
      : await getOrganization(db, session.client_reference_id);
  if (session.mode !== 'subscription' || session.customer === null || !billable(organization)) {
    return await recordOnly(db, event, null, 'ignored');
  }
  const holder = await organizationOfStripe(db, null, session.customer);
  if (
    (holder !== null && holder.id !== organization.id) ||
    (organization.stripeCustomerId !== null && organization.stripeCustomerId !== session.customer)
  ) {
    return await recordOnly(db, event, organization.id, 'ignored');
  }
  await db.batch([
    checkoutLinkStatement(db, organization.id, session.customer, session.subscription),
    stripeEventStatement(db, event, organization.id, 'applied'),
  ]);
  await auditAs(
    c,
    stripeActor(c),
    'billing_subscription_updated',
    { detail: 'Checkout completed' },
    organization.id,
  );
  return 'applied';
}

/** A payment failed or was received: written to the organization's audit log; the status follows in its subscription's event. */
async function applyInvoice(c: Context<AppEnv>, event: StripeEvent): Promise<StripeEventOutcome> {
  const db = c.env.DB;
  const invoice = objectOf(event, invoiceSchema);
  const organization =
    invoice.customer === null ? null : await organizationOfStripe(db, null, invoice.customer);
  if (!billable(organization)) {
    return await recordOnly(db, event, null, 'ignored');
  }
  await recordOnly(db, event, organization.id, 'applied');
  const failed = event.type === 'invoice.payment_failed';
  await auditAs(
    c,
    stripeActor(c),
    failed ? 'billing_payment_failed' : 'billing_payment_received',
    {
      detail: failed
        ? `${formatMoney(invoice.amount_due, invoice.currency)} could not be collected`
        : `${formatMoney(invoice.amount_paid, invoice.currency)} paid`,
    },
    organization.id,
  );
  return 'applied';
}

billingWebhookRoutes.post('/stripe', async (c) => {
  const billing = billingOf(c.get('config'));
  const body = new TextDecoder().decode(await readRequestBytes(c, 'json'));
  const check = await verifyStripeSignature(
    billing.webhookSecret,
    c.req.header(STRIPE_SIGNATURE_HEADER) ?? null,
    body,
    nowSeconds(),
  );
  if (!check.ok) {
    logEvent({
      level: 'warn',
      event: 'billing',
      requestId: c.get('requestId'),
      message: 'refused a Stripe webhook',
      detail: check.reason,
    });
    throw invalid('The Stripe signature did not verify');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw invalid('The Stripe event is not JSON');
  }
  const result = z.safeParse(eventSchema, parsed);
  if (!result.success) {
    throw invalid('The Stripe event could not be read');
  }
  const event = result.data;
  const db = c.env.DB;
  if (await stripeEventSeen(db, event.id)) {
    return c.json({ received: true, outcome: 'duplicate' });
  }
  let outcome: StripeEventOutcome;
  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    outcome = await applySubscription(c, billing, event);
  } else if (event.type === CHECKOUT_COMPLETED) {
    outcome = await applyCheckout(c, event);
  } else if (INVOICE_EVENTS.has(event.type)) {
    outcome = await applyInvoice(c, event);
  } else {
    outcome = await recordOnly(db, event, null, 'ignored');
  }
  return c.json({ received: true, outcome });
});

// --- Checkout and the portal -----------------------------------------------

/** A subscription in any status but ended: the organization changes it in the portal, not a second Checkout. */
function hasSubscription(organization: OrganizationRecord): boolean {
  return organization.stripeSubscriptionId !== null && !ENDED.has(organization.status);
}

/**
 * When Stripe's trial ends (Unix seconds), carrying the organization's own
 * trial over to the second: Checkout is given the trial's end itself, not a
 * count of days, so the subscription's trial ends when the organization's does.
 * Stripe takes a `trial_end` only at least 48 hours ahead (with the hour the
 * session stays open on top), so a trial with less than that left ends at the
 * earliest moment Stripe allows — a little after the organization's own, never
 * before it. Null once the trial is over: Checkout then charges at once.
 */
function checkoutTrialEnd(organization: OrganizationRecord, now: number): number | null {
  if (organization.trialEndsAt === null) {
    return null;
  }
  const end = Math.floor(Date.parse(organization.trialEndsAt) / MILLISECONDS_PER_SECOND);
  if (end <= now) {
    return null;
  }
  return Math.max(end, now + STRIPE_CHECKOUT_MIN_TRIAL_SECONDS + BILLING_TRIAL_CHECKOUT_SECONDS);
}

/**
 * Checkout's field-seat line: the field seats in use, on the field seat's Price
 * for the interval chosen, or none when none are in use. A plan without field
 * seats, or with fewer than are in use, or field seats not sold at that interval
 * here, is refused while field seats are in use, with the way out.
 */
async function checkoutFieldLine(
  c: Context<AppEnv>,
  billing: BillingConfig,
  organization: OrganizationRecord,
  tier: PlanPrice['tier'],
  interval: PlanPrice['interval'],
  now: number,
): Promise<{ price: string; quantity: number }[]> {
  const used = await seatsUsed(c.env.DB, organization.id, now, 'field');
  if (used === 0) {
    return [];
  }
  const tiers = c.get('config').tiers;
  if (tiers?.[tier].features.includes('field_seats') !== true) {
    throw invalid(
      `The ${PLAN_TIER_LABELS[tier]} plan has no field seats, and this organization has ${String(used)}. Remove them, or choose a plan with field seats.`,
    );
  }
  const cap = tiers[tier].fieldSeats;
  if (used > cap) {
    throw invalid(
      `The ${PLAN_TIER_LABELS[tier]} plan has at most ${plural(cap, 'field seat', 'field seats')}, and this organization uses ${String(used)}. Remove some, or choose a larger plan.`,
    );
  }
  const price = fieldPriceOf(billing.prices, interval);
  if (price === null) {
    throw invalid(
      `Field seats are not sold ${interval}ly here, and this organization has ${String(used)}. Choose the other way to pay, or remove them.`,
    );
  }
  return [{ price, quantity: used }];
}

/** 400 when a plan's staff-seat cap is below the seats in use: the paid plans take any number, unless the operator sets one. */
function assertStaffSeatsFit(tiers: TierConfig, tier: PaidPlanTier, seats: number): void {
  const cap = tiers[tier].seats;
  if (cap !== null && seats > cap) {
    throw invalid(
      `The ${PLAN_TIER_LABELS[tier]} plan has at most ${plural(cap, 'staff seat', 'staff seats')}, and this organization uses ${String(seats)}. Remove some, or choose a larger plan.`,
    );
  }
}

/**
 * The address the app is open at, which Stripe sends the browser back to. It is
 * kept with the organization for the renewal reminder's link: the nightly run
 * that mails it answers no request, so it has no address of its own.
 */
async function keptOrigin(c: Context<AppEnv>, organizationId: string): Promise<string> {
  const { origin } = new URL(c.req.url);
  await setBillingOrigin(c.env.DB, organizationId, origin);
  return origin;
}

/**
 * What Checkout asks for beside the payment where the installation has terms:
 * a box to tick that agrees to them and to the renewal, in the words that say
 * how often it renews and where it is canceled. Stripe then keeps the consent
 * with the session. Without terms the request says nothing of either.
 */
function checkoutConsent(
  terms: TermsConfig | null,
  interval: BillingInterval,
): Pick<CheckoutParams, 'consent_collection' | 'custom_text'> {
  if (terms === null) {
    return {};
  }
  const message = tWorker('billing.checkout_consent', {
    termsUrl: terms.termsUrl,
    dpaUrl: terms.dpaUrl,
    interval,
  });
  return {
    consent_collection: { terms_of_service: 'required' },
    custom_text: { terms_of_service_acceptance: { message } },
  };
}

billingRoutes.post('/checkout', async (c) => {
  manager(c);
  const billing = billingOf(c.get('config'));
  const { tier, interval } = await parseJsonBody(c, billingCheckoutSchema);
  const organization = await current(c);
  const tiers = c.get('config').tiers;
  if (organization.tier === null || tiers === null) {
    throw invalid('This is the installation’s own organization: it has every feature and no bill');
  }
  if (hasSubscription(organization)) {
    throw conflict('This organization already has a subscription; change its plan instead');
  }
  const price = priceOf(billing.prices, tier, interval);
  if (price === null) {
    throw invalid(`The ${PLAN_TIER_LABELS[tier]} plan is not sold ${interval}ly here`);
  }
  const now = nowSeconds();
  const seats = Math.max(1, await seatsUsed(c.env.DB, organization.id, now));
  assertStaffSeatsFit(tiers, tier, seats);
  const fieldLine = await checkoutFieldLine(c, billing, organization, tier, interval, now);
  const trialEnd = checkoutTrialEnd(organization, now);
  const origin = await keptOrigin(c, organization.id);
  const user = c.get('user');
  const session = await atStripe(
    async () =>
      await stripeOf(billing).createCheckoutSession({
        mode: 'subscription',
        line_items: [{ price, quantity: seats }, ...fieldLine],
        client_reference_id: organization.id,
        metadata: { organization_id: organization.id },
        subscription_data: {
          metadata: { organization_id: organization.id },
          ...(trialEnd === null
            ? {}
            : {
                trial_end: trialEnd,
                trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
              }),
        },
        ...(trialEnd === null
          ? {}
          : {
              payment_method_collection: 'if_required',
              expires_at: now + BILLING_TRIAL_CHECKOUT_SECONDS,
            }),
        ...(organization.stripeCustomerId === null
          ? user.email === ''
            ? {}
            : { customer_email: user.email }
          : { customer: organization.stripeCustomerId }),
        ...(billing.automaticTax
          ? {
              automatic_tax: { enabled: true },
              tax_id_collection: { enabled: true },
              billing_address_collection: 'required',
              ...(organization.stripeCustomerId === null
                ? {}
                : { customer_update: { address: 'auto', name: 'auto' } }),
            }
          : {}),
        ...checkoutConsent(c.get('config').terms, interval),
        success_url: `${origin}/billing/success`,
        cancel_url: `${origin}/billing/cancel`,
      }),
  );
  await audit(c, 'billing_checkout_started', {
    detail: `${PLAN_TIER_LABELS[tier]} ${midSentence(BILLING_INTERVAL_LABELS[interval])}, ${plural(seats, 'seat', 'seats')}${fieldLine.length === 0 ? '' : `, ${plural(fieldLine[0]?.quantity ?? 0, 'field seat', 'field seats')}`}${trialEnd === null ? '' : `, trial until ${isoAt(trialEnd)}`}`,
  });
  return c.json({ url: session.url });
});

/**
 * The subscription Stripe's cancellation page is opened at, or 409 when there
 * is none to cancel: none that runs, or one already set to end.
 */
function cancelableSubscription(organization: OrganizationRecord): string {
  if (organization.stripeSubscriptionId === null || !subscriptionGoverns(organization.status)) {
    throw conflict('This organization has no subscription to cancel');
  }
  if (organization.cancelAtPeriodEnd) {
    throw conflict('The subscription is already set to end; it will not renew');
  }
  return organization.stripeSubscriptionId;
}

billingRoutes.post('/portal', async (c) => {
  manager(c);
  const billing = billingOf(c.get('config'));
  const { cancel = false } = await parseOptionalJsonBody(c, billingPortalSchema);
  const organization = await current(c);
  const canceling = cancel ? cancelableSubscription(organization) : null;
  if (organization.stripeCustomerId === null) {
    throw invalid('This organization has not subscribed yet; subscribe first');
  }
  const customer = organization.stripeCustomerId;
  const returnUrl = `${await keptOrigin(c, organization.id)}/billing`;
  const session = await atStripe(
    async () =>
      await stripeOf(billing).createPortalSession({
        customer,
        return_url: returnUrl,
        ...(canceling === null
          ? {}
          : {
              flow_data: {
                type: 'subscription_cancel',
                subscription_cancel: { subscription: canceling },
                after_completion: { type: 'redirect', redirect: { return_url: returnUrl } },
              },
            }),
      }),
  );
  await audit(
    c,
    'billing_portal_opened',
    canceling === null ? {} : { detail: 'to cancel the subscription' },
  );
  return c.json({ url: session.url });
});

// --- Prices -----------------------------------------------------------------

interface HeldPrice {
  readonly price: StripePrice;
  /** Unix seconds after which it is read again. */
  readonly until: number;
}

/** The Prices this isolate has read, by id, each kept STRIPE_PRICE_CACHE_SECONDS. */
const heldPrices = new Map<string, HeldPrice>();

/** A Price, from what this isolate read in the last few minutes or else from Stripe. */
async function readPrice(stripe: StripeClient, id: string, now: number): Promise<StripePrice> {
  const held = heldPrices.get(id);
  if (held !== undefined && held.until > now) {
    return held.price;
  }
  const price = await stripe.getPrice(id);
  heldPrices.set(id, { price, until: now + STRIPE_PRICE_CACHE_SECONDS });
  return price;
}

/** A Price's amount for one seat each `interval`, or null where it is not a flat amount for that interval. */
function flatAmount(price: StripePrice, interval: PlanPrice['interval']): number | null {
  const flat = price.recurring?.interval === interval && price.recurring.interval_count === 1;
  return flat ? price.unit_amount : null;
}

/**
 * What a staff seat of each plan Checkout offers costs a period, and a field
 * seat at each interval it is sold at, read from their Stripe Prices so the
 * amounts live only in Stripe: shown beside the Subscribe buttons before anyone
 * leaves for Checkout. A Price that is not a flat amount recurring once each of
 * its interval has no amount here. Stripe out of reach is the 502 every billing
 * call answers; the page then shows the plans without prices, and Checkout
 * still works.
 */
billingRoutes.get('/prices', async (c) => {
  manager(c);
  const billing = billingOf(c.get('config'));
  const stripe = stripeOf(billing);
  const now = nowSeconds();
  const offered = offersOf(billing.prices).flatMap((offer) => {
    const id = priceOf(billing.prices, offer.tier, offer.interval);
    return id === null ? [] : [{ ...offer, id }];
  });
  const fieldOffered = BILLING_INTERVALS.flatMap((interval) => {
    const id = fieldPriceOf(billing.prices, interval);
    return id === null ? [] : [{ interval, id }];
  });
  const [prices, fieldPrices] = await atStripe(
    async () =>
      await Promise.all([
        Promise.all(
          offered.map(async ({ tier, interval, id }): Promise<PlanPrice> => {
            const price = await readPrice(stripe, id, now);
            return {
              tier,
              interval,
              unitAmount: flatAmount(price, interval),
              currency: price.currency,
            };
          }),
        ),
        Promise.all(
          fieldOffered.map(async ({ interval, id }): Promise<FieldPrice> => {
            const price = await readPrice(stripe, id, now);
            return { interval, unitAmount: flatAmount(price, interval), currency: price.currency };
          }),
        ),
      ]),
  );
  return c.json({ prices, fieldPrices });
});

/** The plans and the policies; 503 where the plans are not configured (an install without tiers). */
function catalogOf(config: AppConfig): PlanCatalog {
  if (config.tiers === null || config.policy === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MISCONFIGURED,
      'The plans are not configured on this server (PLAN_TIERS)',
    );
  }
  return { plans: planMatrix(config.tiers), policy: config.policy };
}

/**
 * Every plan as Billing compares them — seats, field seats, properties,
 * storage, features, the footer, the support target — and the published
 * policies (price lock, money-back, the trial's extension, migration help),
 * from the one configuration (PLAN_TIERS, PLAN_POLICY). Nothing here calls
 * Stripe, so it shows however Stripe is.
 */
billingRoutes.get('/plans', (c) => {
  manager(c);
  return c.json(catalogOf(c.get('config')));
});

/**
 * The trial's one extension: an owner or admin, before ever subscribing, has
 * the trial run to PLAN_POLICY.trialExtensionDays from the sign-up — on the
 * trial's tier again if it had fallen to the Free plan — once, with an audit
 * row. Refused (409) with the reason when it cannot be.
 */
billingRoutes.post('/trial-extension', async (c) => {
  manager(c);
  const config = c.get('config');
  const organization = await current(c);
  const now = nowSeconds();
  const until = trialExtendsTo(organization, config.policy, now);
  if (until === null) {
    throw conflict(
      organization.trialExtendedAt === null
        ? 'This trial cannot be extended: it is extended only before subscribing, for an organization that had a trial, and only while the extension would add days'
        : 'This trial has been extended already; it can be extended once',
    );
  }
  if (!(await extendTrial(c.env.DB, organization.id, TRIAL_PLAN_TIER, until, isoAt(now)))) {
    throw conflict('This trial cannot be extended any more');
  }
  await audit(c, 'trial_extended', {
    detail: `to ${until.slice(0, 'YYYY-MM-DD'.length)}, ${String(config.policy?.trialExtensionDays)} days from sign-up`,
  });
  const extended = await current(c);
  return c.json({ organization: await organizationView(c.env.DB, extended, config, now) });
});

// --- Seats -----------------------------------------------------------

/** "staff" or "field" seats: how the audit log and a refusal name a kind. */
const SEAT_WORDS: Readonly<Record<SeatKind, string>> = { staff: '', field: 'field ' };

/**
 * The subscription and its item for a kind of seat: the staff seats' item, or
 * the field seats' — which may not exist yet — with the period the staff item
 * bills to.
 */
async function subscriptionItem(
  stripe: StripeClient,
  billing: BillingConfig,
  organization: OrganizationRecord,
  kind: SeatKind,
): Promise<{
  subscription: StripeSubscription;
  item: StripeSubscription['items']['data'][number] | undefined;
  periodEnd: number;
}> {
  const id = organization.stripeSubscriptionId;
  if (id === null) {
    throw conflict('This organization has no subscription to add a seat to');
  }
  const subscription = await atStripe(async () => await stripe.getSubscription(id));
  const { staff, field } = subscriptionItems(subscription, billing.prices);
  if (staff === undefined) {
    throw new AppError(
      HTTP_STATUS.BAD_GATEWAY,
      API_ERROR.BILLING_UNAVAILABLE,
      'The subscription has no Price at Stripe; open the billing portal to check it',
    );
  }
  return {
    subscription,
    item: kind === 'staff' ? staff : field,
    periodEnd: staff.current_period_end,
  };
}

/**
 * The item change that makes the subscription pay for `quantity` seats of a
 * kind: the item's new quantity; for field seats with no item yet, a new
 * item on the field seat's Price for the subscription's interval; for field
 * seats down to none, the item taken off.
 */
function itemChange(
  billing: BillingConfig,
  organization: OrganizationRecord,
  item: { readonly id: string } | undefined,
  quantity: number,
): FormParams {
  if (item !== undefined) {
    return quantity === 0 ? { id: item.id, deleted: true } : { id: item.id, quantity };
  }
  const price =
    organization.interval === null ? null : fieldPriceOf(billing.prices, organization.interval);
  if (price === null) {
    throw conflict(
      'Field seats are not sold here at the interval this subscription is paid at; ask the operator to set the field seat’s Price',
    );
  }
  return { price, quantity };
}

/** What Stripe says `quantity` paid seats of a kind would cost now, for the rest of the period. */
async function previewSeats(
  billing: BillingConfig,
  organization: OrganizationRecord,
  quantity: number,
  now: number,
  kind: SeatKind,
): Promise<SeatPurchase> {
  const stripe = stripeOf(billing);
  const { subscription, item, periodEnd } = await subscriptionItem(
    stripe,
    billing,
    organization,
    kind,
  );
  const change = itemChange(billing, organization, item, quantity);
  const preview = await atStripe(
    async () =>
      await stripe.previewInvoice({
        customer: subscription.customer,
        subscription: subscription.id,
        subscription_details: {
          items: [change],
          proration_behavior: 'always_invoice',
          proration_date: now,
        },
      }),
  );
  return {
    kind,
    amountDue: preview.amount_due,
    currency: preview.currency,
    quantity,
    prorationDate: now,
    periodEnd: isoAt(periodEnd),
    interval: organization.interval,
  };
}

/** The 402 that shows a seat's price before it is bought. */
function purchaseRequired(purchase: SeatPurchase, message: string): AppError {
  return new AppError(
    HTTP_STATUS.PAYMENT_REQUIRED,
    API_ERROR.SEAT_PURCHASE_REQUIRED,
    `${message} One more costs ${formatMoney(purchase.amountDue, purchase.currency)} now for the rest of this period, and then ${seatsBilledPhrase(purchase)} at each renewal.`,
    {},
    { seatPurchase: purchase },
  );
}

/**
 * Make the subscription pay for `quantity` seats of a kind: first its price,
 * then — once the manager has seen it and confirmed with the moment it was
 * priced at — the change itself, charged at that same proration, once (Stripe's
 * idempotency key) however often the confirmation is sent. A preview older than
 * SEAT_PREVIEW_MAX_AGE_SECONDS, or one dated in the future, is priced again and
 * shown again rather than charged: a stale proration moment would charge less,
 * or more, than the seat costs now. Only a signed-in manager gets here: a token
 * never invites (worker/auth/api-token.ts). The first field seat adds the field
 * item to the subscription.
 */
async function buySeats(
  c: Context<AppEnv>,
  organization: OrganizationRecord,
  quantity: number,
  confirmation: AddSeat | undefined,
  kind: SeatKind,
): Promise<void> {
  const billing = billingOf(c.get('config'));
  const now = nowSeconds();
  if (confirmation === undefined) {
    throw purchaseRequired(
      await previewSeats(billing, organization, quantity, now, kind),
      seatNeededSentence({ kind, quantity }),
    );
  }
  const { prorationDate } = confirmation;
  if (previewStale(prorationDate, now)) {
    throw purchaseRequired(
      await previewSeats(billing, organization, quantity, now, kind),
      'The price shown is out of date, so here it is again.',
    );
  }
  const stripe = stripeOf(billing);
  const { subscription, item } = await subscriptionItem(stripe, billing, organization, kind);
  const updated = await atStripe(
    async () =>
      await stripe.updateSubscription(
        subscription.id,
        {
          items: [itemChange(billing, organization, item, quantity)],
          proration_behavior: 'always_invoice',
          proration_date: prorationDate,
          payment_behavior: 'error_if_incomplete',
        },
        `${kind === 'staff' ? 'seats' : 'field-seats'}-${organization.id}-${String(quantity)}-${String(prorationDate)}`,
      ),
  );
  const paid = (kind === 'staff' ? organization.paidSeats : organization.paidFieldSeats) ?? 0;
  await writeFromStripe(
    c,
    organization,
    updated,
    now,
    `${String(paid)} → ${String(quantity)} paid ${SEAT_WORDS[kind]}seats, charged now for the rest of the period`,
  );
}

/**
 * A seat of a kind for someone a manager adds or invites, or moves to that kind:
 * free within the seats the organization may fill; beyond the ones its
 * subscription pays for, one more bought at the price shown, once confirmed
 * (`buySeats`). 402 `seat_limit` where none can be bought. Call it last, when
 * nothing else can refuse the request, so a seat is never bought for nothing.
 */
export async function takeSeat(
  c: Context<AppEnv>,
  organization: OrganizationRecord,
  kind: SeatKind | null,
  confirmation: AddSeat | undefined,
): Promise<void> {
  if (kind === null) {
    return;
  }
  const tiers = c.get('config').tiers;
  const check = await seatCheck(c.env.DB, organization, tiers, nowSeconds(), 1, 0, kind);
  if (check.kind === 'purchase') {
    await buySeats(c, organization, check.quantity, confirmation, check.seat);
  }
}

/** Whether a price shown at `prorationDate` is too old to charge, or dated ahead. */
function previewStale(prorationDate: number, now: number): boolean {
  return prorationDate > now || now - prorationDate > SEAT_PREVIEW_MAX_AGE_SECONDS;
}

/**
 * The stamp of a reading Stripe gave just now: never older than what the
 * organization holds, since Stripe's answer is newer than every event it has
 * sent so far, so the write is never taken for a late one.
 */
function readingStamp(organization: OrganizationRecord, now: number): number {
  return Math.max(now, organization.billingSyncedAt);
}

/** Write Stripe's own answer about the subscription, and say in the audit log what changed. */
async function writeFromStripe(
  c: Context<AppEnv>,
  organization: OrganizationRecord,
  subscription: StripeSubscription,
  now: number,
  detail: string,
  action: 'billing_seats_changed' | 'billing_plan_changed' = 'billing_seats_changed',
): Promise<void> {
  const billing = billingOf(c.get('config'));
  const state = stateFromSubscription(subscription, billing.prices, organization, now);
  await c.env.DB.batch([
    subscriptionStatement(c.env.DB, organization.id, state, readingStamp(organization, now)),
  ]);
  await audit(c, action, { detail });
}

/**
 * Give seats of one kind back: the subscription pays for the seats still in
 * use from its next renewal, with no credit for the rest of this period
 * (`proration_behavior: none`); the field item is taken off once no field
 * seat is in use. Staff seats never go below one.
 */
async function releaseKind(
  c: Context<AppEnv>,
  billing: BillingConfig,
  organization: OrganizationRecord,
  kind: SeatKind,
  now: number,
): Promise<OrganizationRecord> {
  const paid = (kind === 'staff' ? organization.paidSeats : organization.paidFieldSeats) ?? 0;
  const used = await seatsUsed(c.env.DB, organization.id, now, kind);
  const target = kind === 'staff' ? Math.max(1, used) : used;
  if (target >= paid) {
    return organization;
  }
  const stripe = stripeOf(billing);
  const { subscription, item } = await subscriptionItem(stripe, billing, organization, kind);
  const updated = await stripe.updateSubscription(
    subscription.id,
    {
      items: [itemChange(billing, organization, item, target)],
      proration_behavior: 'none',
    },
    `${kind === 'staff' ? 'seats' : 'field-seats'}-${organization.id}-${String(target)}-release-${String(now)}`,
  );
  await writeFromStripe(
    c,
    organization,
    updated,
    now,
    `${String(paid)} → ${String(target)} paid ${SEAT_WORDS[kind]}seats from the next renewal`,
  );
  return (await getOrganization(c.env.DB, organization.id)) ?? organization;
}

/**
 * Give seats back when a member or an invitation goes: staff seats and field
 * seats alike, each from its next renewal with no credit for the rest of this
 * period. A failure at Stripe never undoes the removal; it is logged, and the
 * seats can be lowered in the billing portal.
 */
export async function releaseSeats(c: Context<AppEnv>): Promise<void> {
  const billing = c.get('config').billing;
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (billing === null || organization === null || !paysForSeats(organization)) {
    return;
  }
  const now = nowSeconds();
  try {
    const afterStaff = await releaseKind(c, billing, organization, 'staff', now);
    await releaseKind(c, billing, afterStaff, 'field', now);
  } catch (error) {
    logEvent({
      level: 'warn',
      event: 'billing',
      requestId: c.get('requestId'),
      message: 'could not give seats back at Stripe',
      detail: error instanceof Error ? error.message : 'unknown',
    });
  }
}

// --- Moving to another plan -------------------------------------------

/** A plan change worked out: what Stripe is asked for, and the seats it carries over. */
interface PlannedChange {
  readonly organization: OrganizationRecord;
  readonly subscription: StripeSubscription;
  readonly items: FormParams[];
  /** The Prices each renewal is billed at, with their quantities. */
  readonly renewal: readonly SeatLine[];
  readonly staffSeats: number;
  readonly fieldSeats: number;
  /** When the period the change falls in ends; null when it starts a new one today. */
  readonly periodEnd: string | null;
}

/** A Price and how many seats are billed at it. */
interface SeatLine {
  readonly price: string;
  readonly quantity: number;
}

/**
 * The field seats once the plan has changed: their item left alone, at the Price
 * it has, while the way to pay stays the same; moved to the field seat's Price
 * for the new one; or taken off where there is none, or the plan has no field
 * seats (`cap` 0). Seats paid for beyond the plan's cap are given up: nobody
 * could fill them.
 */
function fieldAfter(
  prices: BillingConfig['prices'],
  field: StripeSubscription['items']['data'][number] | undefined,
  cap: number,
  interval: PlanPrice['interval'],
  sameInterval: boolean,
): { readonly items: FormParams[]; readonly renewal: readonly SeatLine[] } {
  if (field === undefined) {
    return { items: [], renewal: [] };
  }
  const price = sameInterval ? field.price.id : fieldPriceOf(prices, interval);
  if (cap === 0 || price === null) {
    return { items: [{ id: field.id, deleted: true }], renewal: [] };
  }
  const paid = field.quantity ?? 0;
  const line: SeatLine = { price, quantity: Math.min(paid, cap) };
  const unchanged = sameInterval && line.quantity === paid;
  return { items: unchanged ? [] : [{ id: field.id, ...line }], renewal: [line] };
}

/** The subscription a plan change is made to, or the refusal: none, one that owes, or one set to end. */
async function changeable(c: Context<AppEnv>): Promise<OrganizationRecord> {
  const organization = await current(c);
  if (organization.tier === null || !hasSubscription(organization)) {
    throw conflict('This organization has no subscription; subscribe first');
  }
  if (organization.status !== 'active' && organization.status !== 'trialing') {
    throw conflict('Pay the open bill first, with Manage billing; then change the plan');
  }
  if (organization.cancelAtPeriodEnd) {
    throw conflict(
      'This subscription is set to end. Reactivate it first, with Manage billing; then change the plan',
    );
  }
  return organization;
}

/**
 * What a move to a tier and interval changes: the staff item to that tier's
 * Price with its seats as they are (up to the plan's cap, where the operator set
 * one), and the field item as `fieldAfter` says.
 * Refused while seats are in use that the plan, or the way to pay, has no room
 * or no Price for.
 */
async function planChangeOf(
  c: Context<AppEnv>,
  billing: BillingConfig,
  tier: PaidPlanTier,
  interval: PlanPrice['interval'],
  now: number,
): Promise<PlannedChange> {
  const organization = await changeable(c);
  if (organization.tier === tier && organization.interval === interval) {
    throw conflict('This organization is on that plan already');
  }
  const price = priceOf(billing.prices, tier, interval);
  const { tiers } = c.get('config');
  if (price === null || tiers === null) {
    throw invalid(`The ${PLAN_TIER_LABELS[tier]} plan is not sold ${interval}ly here`);
  }
  assertStaffSeatsFit(tiers, tier, await seatsUsed(c.env.DB, organization.id, now));
  await checkoutFieldLine(c, billing, organization, tier, interval, now);
  const { subscription, item, periodEnd } = await subscriptionItem(
    stripeOf(billing),
    billing,
    organization,
    'staff',
  );
  const sameInterval = organization.interval === interval;
  const field = fieldAfter(
    billing.prices,
    subscriptionItems(subscription, billing.prices).field,
    tiers[tier].features.includes('field_seats') ? tiers[tier].fieldSeats : 0,
    interval,
    sameInterval,
  );
  const paid = item?.quantity ?? 1;
  const staff: SeatLine = { price, quantity: Math.min(paid, tiers[tier].seats ?? paid) };
  return {
    organization,
    subscription,
    items: [{ ...(item === undefined ? {} : { id: item.id }), ...staff }, ...field.items],
    renewal: [staff, ...field.renewal],
    staffSeats: staff.quantity,
    fieldSeats: field.renewal[0]?.quantity ?? 0,
    periodEnd:
      sameInterval || organization.status === 'trialing'
        ? (organization.periodEnd ?? isoAt(periodEnd))
        : null,
  };
}

/** What each renewal comes to, before tax: the Prices by their quantities, or null where one is not a flat amount. */
async function renewalAmount(
  stripe: StripeClient,
  lines: PlannedChange['renewal'],
  interval: BillingInterval,
  now: number,
): Promise<number | null> {
  let sum = 0;
  for (const { price, quantity } of lines) {
    const unit = flatAmount(await readPrice(stripe, price, now), interval);
    if (unit === null) {
      return null;
    }
    sum += unit * quantity;
  }
  return sum;
}

/**
 * What a planned change comes to at the moment it is prorated from, with nothing
 * changed: due now for the rest of the period (or kept as credit, for a smaller
 * plan), and at each renewal.
 */
async function priceOfChange(
  billing: BillingConfig,
  planned: PlannedChange,
  { tier, interval }: BillingCheckout,
  prorationDate: number,
  now: number,
): Promise<PlanChange> {
  const stripe = stripeOf(billing);
  const [preview, renewal] = await atStripe(
    async () =>
      await Promise.all([
        stripe.previewInvoice({
          customer: planned.subscription.customer,
          subscription: planned.subscription.id,
          subscription_details: {
            items: planned.items,
            proration_behavior: 'always_invoice',
            proration_date: prorationDate,
          },
        }),
        renewalAmount(stripe, planned.renewal, interval, now),
      ]),
  );
  return {
    tier,
    interval,
    staffSeats: planned.staffSeats,
    fieldSeats: planned.fieldSeats,
    amountDue: preview.amount_due,
    credit: Math.max(0, -preview.total),
    renewalAmount: renewal,
    currency: preview.currency,
    periodEnd: planned.periodEnd,
    prorationDate,
  };
}

/** What moving to another plan, or another way to pay, comes to now. */
billingRoutes.post('/plan/preview', async (c) => {
  manager(c);
  const billing = billingOf(c.get('config'));
  const choice = await parseJsonBody(c, billingCheckoutSchema);
  const now = nowSeconds();
  const planned = await planChangeOf(c, billing, choice.tier, choice.interval, now);
  return c.json({ change: await priceOfChange(billing, planned, choice, now, now) });
});

/**
 * Whether a change still comes to what the manager was shown and agreed to: the
 * same seats, and the same money today and at each renewal. A seat bought or
 * given back meanwhile, a credit used, or a new period makes it another price.
 */
function asShown(shown: PlanChangeInput, now: PlanChange): boolean {
  return (
    shown.staffSeats === now.staffSeats &&
    shown.fieldSeats === now.fieldSeats &&
    shown.amountDue === now.amountDue &&
    shown.credit === now.credit &&
    shown.renewalAmount === now.renewalAmount
  );
}

/**
 * The move itself, charged at the price that was shown, once however often it is
 * sent (Stripe's idempotency key). A price shown too long ago is not charged, nor
 * one that is no longer what the move comes to (`asShown`): 409, and the page
 * shows today's. A declined card changes nothing.
 */
billingRoutes.post('/plan', async (c) => {
  manager(c);
  const config = c.get('config');
  const billing = billingOf(config);
  const shown = await parseJsonBody(c, planChangeInputSchema);
  const { tier, interval, prorationDate } = shown;
  const now = nowSeconds();
  if (previewStale(prorationDate, now)) {
    throw conflict('The price shown is out of date; look at it again before changing the plan');
  }
  const planned = await planChangeOf(c, billing, tier, interval, now);
  if (!asShown(shown, await priceOfChange(billing, planned, shown, prorationDate, now))) {
    throw conflict(
      'The seats or the price changed since they were shown; look at them again before changing the plan',
    );
  }
  const { organization, subscription } = planned;
  const updated = await atStripe(
    async () =>
      await stripeOf(billing).updateSubscription(
        subscription.id,
        {
          items: planned.items,
          proration_behavior: 'always_invoice',
          proration_date: prorationDate,
          payment_behavior: 'error_if_incomplete',
        },
        `plan-${organization.id}-${tier}-${interval}-${String(prorationDate)}`,
      ),
  );
  const before = describeState(organization);
  await writeFromStripe(
    c,
    organization,
    updated,
    now,
    `${before} → ${PLAN_TIER_LABELS[tier]} ${midSentence(BILLING_INTERVAL_LABELS[interval])}`,
    'billing_plan_changed',
  );
  const changed = await current(c);
  return c.json({ organization: await organizationView(c.env.DB, changed, config, now) });
});

// --- The nightly reconciliation --------------------------------------

/**
 * What each renewal of a subscription costs before tax, written out: its own
 * items by their Prices, which may be ones no longer sold. Null where one is
 * not a flat amount, or cannot be read tonight: the reminder then goes out
 * without it, since its day matters more.
 */
async function renewalPrice(
  stripe: StripeClient,
  subscription: StripeSubscription,
  interval: BillingInterval,
  now: number,
): Promise<string | null> {
  const lines = subscription.items.data.map((item) => ({
    price: item.price.id,
    quantity: item.quantity ?? 0,
  }));
  const [first] = lines;
  if (first === undefined) {
    return null;
  }
  try {
    const amount = await renewalAmount(stripe, lines, interval, now);
    const { currency } = await readPrice(stripe, first.price, now);
    return amount === null ? null : formatMoney(amount, currency);
  } catch (error) {
    logEvent({
      level: 'warn',
      event: 'billing',
      message: 'a renewal reminder could not read its price',
      detail: `${subscription.id}: ${error instanceof Error ? error.message : 'unknown'}`,
    });
    return null;
  }
}

/**
 * Mail the managers that the plan is about to renew for another year, once for
 * each renewal, from the subscription the night's reconciliation has just read.
 * The day is written only after a mail has gone, so a night without mail, or
 * with every mail refused, is made up for the next.
 */
async function remindOfRenewal(
  db: D1Database,
  config: AppConfig,
  stripe: StripeClient,
  organization: OrganizationRecord,
  renewal: { readonly subscription: StripeSubscription; readonly state: SubscriptionState },
  now: number,
): Promise<void> {
  const { subscription, state } = renewal;
  const { tier, interval } = state;
  const day = renewalToRemindOf(
    state,
    subscription.start_date,
    organization.renewalRemindedFor,
    now,
  );
  if (day === null || tier === null || interval === null || config.mail === null) {
    return;
  }
  const managers = await listConfirmedManagerEmails(db, organization.id);
  if (managers.length === 0) {
    logEvent({
      level: 'warn',
      event: 'billing',
      message: 'a renewal reminder has nobody to go to: no owner or admin has a confirmed address',
      detail: organization.id,
    });
    return;
  }
  const amount = await renewalPrice(stripe, subscription, interval, now);
  const sent = await sendToEach(
    config.mail,
    managers,
    (to) =>
      renewalReminderMail('en', {
        to,
        app: config.appName,
        organization: organization.name,
        plan: PLAN_TIER_LABELS[tier],
        interval,
        day,
        amount,
        staffSeats: state.paidSeats ?? 0,
        fieldSeats: state.paidFieldSeats ?? 0,
        support: config.policy?.supportEmail ?? null,
        link: organization.billingOrigin === '' ? '' : `${organization.billingOrigin}/billing`,
      }),
    'renewal reminder mail not sent',
  );
  if (sent === 0) {
    return;
  }
  await setRenewalReminded(db, organization.id, day);
  await recordAuditEvent(db, {
    organizationId: organization.id,
    action: 'renewal_reminder_sent',
    actorId: null,
    actorUsername: config.appName,
    ip: '',
    userAgent: '',
    detail: `renews on ${day}; mailed to ${plural(sent, 'person', 'people')}`,
  });
}

/** What the reconciliation did for one organization. */
export type Reconciliation = 'skipped' | 'unchanged' | 'repaired' | 'failed';

/**
 * Read the organization's live subscription back from Stripe and repair any
 * drift a lost or late webhook left (the cron runs it nightly,
 * worker/index.ts), with an audit row naming what was repaired, and remind the
 * managers of a yearly renewal that is near (`remindOfRenewal`), from the same
 * reading. An ended subscription has nothing left to read; a failure at Stripe
 * is logged and tried again the next night.
 */
export async function reconcileBilling(
  db: D1Database,
  config: AppConfig,
  organizationId: string,
  now: number,
): Promise<Reconciliation> {
  const organization = await getOrganization(db, organizationId);
  const id = organization?.stripeSubscriptionId ?? null;
  if (
    config.billing === null ||
    !billable(organization) ||
    id === null ||
    ENDED.has(organization.status)
  ) {
    return 'skipped';
  }
  const stripe = stripeOf(config.billing);
  let subscription: StripeSubscription;
  try {
    subscription = await stripe.getSubscription(id);
  } catch (error) {
    logEvent({
      level: 'warn',
      event: 'billing',
      message: 'reconciliation could not read the subscription',
      detail: `${organizationId}: ${error instanceof Error ? error.message : 'unknown'}`,
    });
    return 'failed';
  }
  const state = stateFromSubscription(subscription, config.billing.prices, organization, now);
  const repaired = await repairDrift(db, config, organization, state, now);
  await remindOfRenewal(db, config, stripe, organization, { subscription, state }, now);
  return repaired ? 'repaired' : 'unchanged';
}

/** Write what drifted from Stripe back, and an audit row of it; whether there was anything to write. */
async function repairDrift(
  db: D1Database,
  config: AppConfig,
  organization: OrganizationRecord,
  state: SubscriptionState,
  now: number,
): Promise<boolean> {
  const drift = driftBetween(organization, state);
  if (drift.length === 0) {
    return false;
  }
  const [written] = await db.batch([
    subscriptionStatement(db, organization.id, state, readingStamp(organization, now)),
  ]);
  if ((written?.meta.changes ?? 0) === 0) {
    return false;
  }
  await recordAuditEvent(db, {
    organizationId: organization.id,
    action: 'billing_reconciled',
    actorId: null,
    actorUsername: config.appName,
    ip: '',
    userAgent: '',
    detail: `${drift.join(', ')} repaired from Stripe: ${describeState(state)}`,
  });
  return true;
}
