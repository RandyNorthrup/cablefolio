// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BILLING_CANCELLED_KEEP_SECONDS,
  BILLING_GRACE_SECONDS,
  BILLING_INTERVALS,
  BILLING_RECONCILE_HOUR_UTC,
  CRON_INTERVAL_SECONDS,
  MILLISECONDS_PER_SECOND,
  RENEWAL_REMINDER_SECONDS,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
} from '../../shared/constants.ts';
import {
  type BillingInterval,
  FREE_PLAN_TIER,
  PAID_PLAN_TIERS,
  type PaidPlanTier,
  type PlanStanding,
  type PlanTier,
  type SubscriptionStatus,
} from '../../shared/schemas/organization.ts';
import type { StripePrices } from '../env.ts';
import type { StripeSubscription } from './stripe.ts';

// The organization's subscription as billing reasons about it, with nothing
// here reading a request, the database, or Stripe: the Price a tier and
// interval is sold at and back (and the field seat's), the state a Stripe
// subscription object says, where an organization stands (on the Free plan,
// paid up, in its grace period, read-only), which renewal its managers are to be
// reminded of, and when the nightly reconciliation runs.

/** What the organizations table holds of a subscription (migration 0110). */
export interface SubscriptionState {
  readonly stripeCustomerId: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly status: SubscriptionStatus | null;
  /** The tier the subscription's Price is for (`plan_tier`). */
  readonly tier: PlanTier | null;
  readonly interval: BillingInterval | null;
  readonly paidSeats: number | null;
  /** The field item's quantity (0 when the subscription has none); null without a subscription. */
  readonly paidFieldSeats: number | null;
  readonly periodEnd: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly graceEndsAt: string | null;
  readonly endedAt: string | null;
}

/** The fields that are the subscription's, in the order a drift is reported. */
export const SUBSCRIPTION_FIELDS = [
  'stripeSubscriptionId',
  'status',
  'tier',
  'interval',
  'paidSeats',
  'paidFieldSeats',
  'periodEnd',
  'cancelAtPeriodEnd',
  'graceEndsAt',
  'endedAt',
] as const satisfies readonly (keyof SubscriptionState)[];

/** A paid tier and the interval it is billed at: what one Price is. */
export interface PricedPlan {
  readonly tier: PaidPlanTier;
  readonly interval: BillingInterval;
}

/** Every paid tier and interval STRIPE_PRICES sells, tier by tier. */
export function offersOf(prices: StripePrices): PricedPlan[] {
  return PAID_PLAN_TIERS.flatMap((tier) =>
    BILLING_INTERVALS.filter((interval) => prices[tier]?.[interval] !== undefined).map(
      (interval) => ({ tier, interval }),
    ),
  );
}

/** The Price a paid tier is sold at for an interval, or null where it is not sold. */
export function priceOf(
  prices: StripePrices,
  tier: PaidPlanTier,
  interval: BillingInterval,
): string | null {
  return prices[tier]?.[interval] ?? null;
}

/** The field seat's Price for an interval, or null where field seats are not sold at it. */
export function fieldPriceOf(prices: StripePrices, interval: BillingInterval): string | null {
  return prices.field?.[interval] ?? null;
}

/** Whether a Price is, or was, the one a tier or the field seat is sold at for an interval. */
function isPriceOf(
  prices: StripePrices,
  sold: PaidPlanTier | 'field',
  interval: BillingInterval,
  priceId: string,
): boolean {
  const held = prices[sold];
  return held?.[interval] === priceId || held?.past?.[interval]?.includes(priceId) === true;
}

/** Whether a Price is one of the field seat's, today's or a past one. */
export function isFieldPrice(prices: StripePrices, priceId: string): boolean {
  return BILLING_INTERVALS.some((interval) => isPriceOf(prices, 'field', interval, priceId));
}

/** A subscription item as billing reads it: its id, Price, quantity, and period. */
type SubscriptionItem = StripeSubscription['items']['data'][number];

/**
 * A subscription's two items: the staff seats' — the item on a tier's Price,
 * else the first that is not a field seat's — and the field seats', when it has
 * one.
 */
export function subscriptionItems(
  subscription: StripeSubscription,
  prices: StripePrices,
): { readonly staff: SubscriptionItem | undefined; readonly field: SubscriptionItem | undefined } {
  const items = subscription.items.data;
  const staff =
    items.find((item) => planOfPrice(prices, item.price.id) !== null) ??
    items.find((item) => !isFieldPrice(prices, item.price.id));
  return { staff, field: items.find((item) => isFieldPrice(prices, item.price.id)) };
}

/**
 * The tier and interval a Price stands for, today's or a past one a subscriber
 * still pays; null for a Price this server never sold.
 */
export function planOfPrice(prices: StripePrices, priceId: string): PricedPlan | null {
  for (const tier of PAID_PLAN_TIERS) {
    const interval = BILLING_INTERVALS.find((each) => isPriceOf(prices, tier, each, priceId));
    if (interval !== undefined) {
      return { tier, interval };
    }
  }
  return null;
}

/** A Unix second as the ISO text the columns hold. */
function isoOf(seconds: number): string {
  return new Date(seconds * MILLISECONDS_PER_SECOND).toISOString();
}

/** The day a Unix second falls on in UTC, YYYY-MM-DD. */
function isoDayOf(seconds: number): string {
  return isoOf(seconds).slice(0, 'YYYY-MM-DD'.length);
}

/**
 * When a subscription's current period ends (Stripe's trial, while it is on
 * one), and whether the subscription ends with it. Stripe says a cancellation
 * in one of two ways: `cancel_at_period_end`, or — the Billing Portal's, on the
 * subscriptions Checkout makes now — a `cancel_at` moment with the flag left
 * false. A `cancel_at` after this period is a later period's to say.
 */
function endOf(
  subscription: StripeSubscription,
  item: SubscriptionItem | undefined,
): { readonly periodEnd: number | null; readonly ends: boolean } {
  const trialEnd = subscription.status === 'trialing' ? (subscription.trial_end ?? null) : null;
  const periodEnd = trialEnd ?? item?.current_period_end ?? null;
  const cancelAt = subscription.cancel_at ?? null;
  if (cancelAt === null || (periodEnd !== null && cancelAt > periodEnd)) {
    return { periodEnd, ends: subscription.cancel_at_period_end };
  }
  return { periodEnd: cancelAt, ends: true };
}

/**
 * What a Stripe subscription says the organization's subscription is, at the
 * moment `at` (Unix seconds) the event or the reading was made. A Price this
 * server never sold keeps the tier and interval it had, rather than
 * guessing. The grace period starts the first time the subscription is seen
 * past due and is kept while it stays so; any other status ends it. On Stripe's
 * trial the period is the trial, so the period end held is the trial's end,
 * read from `trial_end` itself: that is the subscription's own trial, which the
 * app shows instead of the organization's.
 */
export function stateFromSubscription(
  subscription: StripeSubscription,
  prices: StripePrices,
  before: SubscriptionState,
  at: number,
): SubscriptionState {
  const { staff: item, field } = subscriptionItems(subscription, prices);
  const plan = item === undefined ? null : planOfPrice(prices, item.price.id);
  const pastDue = subscription.status === 'past_due';
  const { periodEnd, ends } = endOf(subscription, item);
  return {
    stripeCustomerId: subscription.customer,
    stripeSubscriptionId: subscription.id,
    status: subscription.status,
    tier: plan?.tier ?? before.tier,
    interval: plan?.interval ?? before.interval,
    paidSeats: item?.quantity ?? null,
    paidFieldSeats: item === undefined ? null : (field?.quantity ?? 0),
    periodEnd: periodEnd === null ? null : isoOf(periodEnd),
    cancelAtPeriodEnd: ends,
    graceEndsAt: pastDue ? (before.graceEndsAt ?? isoOf(at + BILLING_GRACE_SECONDS)) : null,
    endedAt:
      subscription.ended_at === undefined || subscription.ended_at === null
        ? null
        : isoOf(subscription.ended_at),
  };
}

/** The subscription fields that differ between two states: what a reconciliation repaired. */
export function driftBetween(before: SubscriptionState, after: SubscriptionState): string[] {
  return SUBSCRIPTION_FIELDS.filter((field) => before[field] !== after[field]);
}

/** What `standingOf` reads: the plan columns of 0109 and 0110. */
export interface StandingInput {
  readonly tier: PlanTier | null;
  readonly trialEndsAt: string | null;
  readonly status: SubscriptionStatus | null;
  readonly graceEndsAt: string | null;
}

/** Statuses of a subscription that never began, or ended: the trial, if any, still governs. */
const NOT_LIVE: ReadonlySet<SubscriptionStatus> = new Set([
  'incomplete',
  'incomplete_expired',
  'canceled',
]);

/**
 * Whether a subscription governs the organization: one on Stripe's trial, paid
 * up (ending at the period's end or not), past due, unpaid, or paused. While
 * one does, the organization's own trial is over as far as the plan goes — its
 * seats, its standing, and the dates the app shows follow the subscription —
 * even when the sign-up's fourteen days have not run out.
 */
export function subscriptionGoverns(status: SubscriptionStatus | null): boolean {
  return status !== null && !NOT_LIVE.has(status);
}

/**
 * Where an organization stands at `now` (ISO). The installation's own (no tier)
 * is never billed. A subscription paid up, or on Stripe's trial, is active; one
 * past due is in its grace period until it ends, then overdue; one unpaid or
 * paused is overdue; one canceled is canceled. Without a live subscription an
 * organization on the Free tier is `free`; otherwise its own trial governs:
 * running, ended (until it falls to the Free plan, worker/http/plan.ts
 * `settlePlan`), or — for a tier the operator set with no trial at all —
 * active.
 */
export function standingOf(state: StandingInput, now: string): PlanStanding {
  if (state.tier === null) {
    return 'unbilled';
  }
  const { status } = state;
  if (status === 'active' || status === 'trialing') {
    return 'active';
  }
  if (status === 'past_due') {
    return state.graceEndsAt !== null && state.graceEndsAt > now ? 'grace' : 'overdue';
  }
  if (subscriptionGoverns(status)) {
    return 'overdue';
  }
  if (state.tier === FREE_PLAN_TIER && status !== 'canceled') {
    return 'free';
  }
  if (state.trialEndsAt !== null && state.trialEndsAt > now) {
    return 'trial';
  }
  if (status === 'canceled') {
    return 'cancelled';
  }
  if (status !== null) {
    return 'overdue';
  }
  return state.trialEndsAt === null ? 'active' : 'trial_ended';
}

/** The moments a canceled organization's time could run out at: its subscription's end and its trial's. */
export interface Ends {
  readonly endedAt: string | null;
  readonly trialEndsAt: string | null;
}

/**
 * Until when a canceled organization's data is kept, read-only: 30 days from
 * whichever ended last of the subscription and the trial, and nothing before
 * the subscription has ended. A cancellation made in the Billing Portal ends
 * the subscription with the period paid for, so that time is never lost. A
 * subscription ended inside a period was refunded, or its renewal was never
 * paid: the rest of that period is not the organization's, and counting it
 * would keep a refunded yearly customer's data for a year longer than the terms
 * say.
 */
export function keptUntil(ends: Ends): string | null {
  if (ends.endedAt === null) {
    return null;
  }
  const last = Math.max(
    ...[ends.endedAt, ends.trialEndsAt]
      .filter((moment): moment is string => moment !== null)
      .map((moment) => Date.parse(moment)),
  );
  return isoOf(last / MILLISECONDS_PER_SECOND + BILLING_CANCELLED_KEEP_SECONDS);
}

/** `moment`'s day and time in another year, in UTC: February 29 is the 28th where there is none, as Stripe has it. */
function inYear(moment: Date, year: number): number {
  const month = moment.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const moved = new Date(moment);
  moved.setUTCFullYear(year, month, Math.min(moment.getUTCDate(), lastDay));
  return moved.getTime() / MILLISECONDS_PER_SECOND;
}

/**
 * The next yearly mark of a subscription after `now` (Unix seconds): for one
 * billed yearly the end of its period; for one billed monthly the anniversary
 * of `startDate`, when it goes on for another year. Null where neither can be
 * said.
 */
function nextYearlyMark(
  state: Pick<SubscriptionState, 'interval' | 'periodEnd'>,
  startDate: number,
  now: number,
): number | null {
  if (state.interval === 'year' && state.periodEnd !== null) {
    const end = Date.parse(state.periodEnd) / MILLISECONDS_PER_SECOND;
    return end > now ? end : null;
  }
  if (state.interval !== 'month') {
    return null;
  }
  const began = new Date(startDate * MILLISECONDS_PER_SECOND);
  const thisYear = new Date(now * MILLISECONDS_PER_SECOND).getUTCFullYear();
  const mark = inYear(began, thisYear);
  return mark > now ? mark : inYear(began, thisYear + 1);
}

/**
 * The renewal day (YYYY-MM-DD) the managers are to be reminded of at `now`, or
 * null: only a subscription that is paid up and goes on by itself has one, from
 * RENEWAL_REMINDER_SECONDS before its next yearly mark, and each is told once
 * (`remindedFor` is the last one told).
 */
export function renewalToRemindOf(
  state: Pick<SubscriptionState, 'status' | 'interval' | 'periodEnd' | 'cancelAtPeriodEnd'>,
  startDate: number,
  remindedFor: string | null,
  now: number,
): string | null {
  if (state.status !== 'active' || state.cancelAtPeriodEnd) {
    return null;
  }
  const mark = nextYearlyMark(state, startDate, now);
  if (mark === null || mark - now > RENEWAL_REMINDER_SECONDS) {
    return null;
  }
  const day = isoDayOf(mark);
  return day === remindedFor ? null : day;
}

/**
 * Whether the cron run at `nowSeconds` is the night's reconciliation: the
 * first five-minute run at or after BILLING_RECONCILE_HOUR_UTC, so exactly
 * one run a day does it.
 */
export function isNightlyRun(nowSeconds: number): boolean {
  const start = BILLING_RECONCILE_HOUR_UTC * SECONDS_PER_HOUR;
  const intoDay = nowSeconds % SECONDS_PER_DAY;
  return intoDay >= start && intoDay < start + CRON_INTERVAL_SECONDS;
}
