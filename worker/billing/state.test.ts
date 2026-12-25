// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  BILLING_CANCELLED_KEEP_DAYS,
  BILLING_GRACE_SECONDS,
  BILLING_RECONCILE_HOUR_UTC,
  CRON_INTERVAL_SECONDS,
  RENEWAL_REMINDER_DAYS,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
} from '../../shared/constants.ts';
import {
  driftBetween,
  fieldPriceOf,
  isFieldPrice,
  isNightlyRun,
  keptUntil,
  offersOf,
  planOfPrice,
  priceOf,
  renewalToRemindOf,
  type StandingInput,
  standingOf,
  type SubscriptionState,
  stateFromSubscription,
  subscriptionGoverns,
  subscriptionItems,
} from './state.ts';
import type { StripePrices } from '../env.ts';
import type { StripeSubscription } from './stripe.ts';

// The subscription as billing reasons about it: Prices to tiers and back, the
// state a Stripe subscription says (the grace period started once and kept, a
// Price not sold here leaving the tier as it was), the drift a reconciliation
// repairs, where an organization stands in every status, how long a canceled
// one is kept, the yearly renewal its managers are reminded of (both ways of
// being billed, the edges of its four weeks, a leap day), and the one nightly
// run.

const PRICES: StripePrices = {
  starter: { month: 'price_s_m' },
  pro: { month: 'price_p_m', year: 'price_p_y' },
  field: { month: 'price_f_m', year: 'price_f_y' },
};
const AT = 1_800_000_000;
const ISO_AT = new Date(AT * 1000).toISOString();

/** A Unix second as the state holds it. */
function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

const BLANK: SubscriptionState = {
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  status: null,
  tier: 'pro',
  interval: null,
  paidSeats: null,
  paidFieldSeats: null,
  periodEnd: null,
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  endedAt: null,
};

function subscription(overrides: Partial<StripeSubscription> = {}): StripeSubscription {
  return {
    id: 'sub_1',
    customer: 'cus_1',
    status: 'active',
    start_date: AT,
    cancel_at_period_end: false,
    ended_at: null,
    metadata: {},
    items: {
      data: [
        {
          id: 'si_1',
          quantity: 4,
          price: { id: 'price_p_y' },
          current_period_start: AT,
          current_period_end: AT + SECONDS_PER_DAY,
        },
      ],
    },
    ...overrides,
  };
}

describe('the Prices', () => {
  it('lists what is sold, tier by tier, and maps a Price to its tier and interval and back', () => {
    expect(offersOf(PRICES)).toEqual([
      { tier: 'starter', interval: 'month' },
      { tier: 'pro', interval: 'month' },
      { tier: 'pro', interval: 'year' },
    ]);
    expect(priceOf(PRICES, 'pro', 'year')).toBe('price_p_y');
    expect(priceOf(PRICES, 'business', 'month')).toBeNull();
    expect(planOfPrice(PRICES, 'price_s_m')).toEqual({ tier: 'starter', interval: 'month' });
    expect(planOfPrice(PRICES, 'price_unknown')).toBeNull();
  });
});

describe('a Price once sold', () => {
  const REPRICED: StripePrices = {
    pro: {
      month: 'price_new_m',
      past: { month: ['price_p_m', 'price_older_m'], year: ['price_p_y'] },
    },
    field: { year: 'price_new_f_y', past: { year: ['price_f_y'] } },
  };

  it('still stands for its tier and interval, or for the field seat, and is not offered', () => {
    expect(planOfPrice(REPRICED, 'price_older_m')).toEqual({ tier: 'pro', interval: 'month' });
    // Past Prices are known even at an interval no longer sold.
    expect(planOfPrice(REPRICED, 'price_p_y')).toEqual({ tier: 'pro', interval: 'year' });
    expect(isFieldPrice(REPRICED, 'price_f_y')).toBe(true);
    expect(planOfPrice(REPRICED, 'price_f_y')).toBeNull();
    expect(offersOf(REPRICED)).toEqual([{ tier: 'pro', interval: 'month' }]);
    expect(priceOf(REPRICED, 'pro', 'year')).toBeNull();
    expect(fieldPriceOf(REPRICED, 'year')).toBe('price_new_f_y');
  });
});

describe('the field seat’s Prices', () => {
  it('sells the field seat apart from the tiers, by interval, and tells its Prices from theirs', () => {
    expect(fieldPriceOf(PRICES, 'year')).toBe('price_f_y');
    expect(fieldPriceOf({ pro: { month: 'price_p_m' } }, 'month')).toBeNull();
    expect(isFieldPrice(PRICES, 'price_f_m')).toBe(true);
    expect(isFieldPrice(PRICES, 'price_p_m')).toBe(false);
    // The field seat is never one of the tiers Checkout offers (the list above has none).
    expect(planOfPrice(PRICES, 'price_f_m')).toBeNull();
  });

  it('finds the staff item and the field item whatever order Stripe lists them in', () => {
    const withField = subscription({
      items: {
        data: [
          {
            id: 'si_field',
            quantity: 7,
            price: { id: 'price_f_y' },
            current_period_start: AT,
            current_period_end: AT + SECONDS_PER_DAY,
          },
          {
            id: 'si_staff',
            quantity: 4,
            price: { id: 'price_p_y' },
            current_period_start: AT,
            current_period_end: AT + SECONDS_PER_DAY,
          },
        ],
      },
    });
    const items = subscriptionItems(withField, PRICES);
    expect(items.staff?.id).toBe('si_staff');
    expect(items.field?.id).toBe('si_field');
    expect(stateFromSubscription(withField, PRICES, BLANK, AT)).toMatchObject({
      tier: 'pro',
      paidSeats: 4,
      paidFieldSeats: 7,
    });
    // Without a field item the subscription pays for no field seat.
    expect(subscriptionItems(subscription(), PRICES).field).toBeUndefined();
    expect(stateFromSubscription(subscription(), PRICES, BLANK, AT).paidFieldSeats).toBe(0);
  });
});

describe('stateFromSubscription', () => {
  it('reads the status, tier, interval, seats, period, and ending from the subscription', () => {
    expect(
      stateFromSubscription(
        subscription({ cancel_at_period_end: true, ended_at: AT }),
        PRICES,
        BLANK,
        AT,
      ),
    ).toEqual({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      tier: 'pro',
      interval: 'year',
      paidSeats: 4,
      paidFieldSeats: 0,
      periodEnd: new Date((AT + SECONDS_PER_DAY) * 1000).toISOString(),
      cancelAtPeriodEnd: true,
      graceEndsAt: null,
      endedAt: ISO_AT,
    });
  });

  it('starts the grace period the first time it is past due, keeps it, and ends it with any other status', () => {
    const first = stateFromSubscription(subscription({ status: 'past_due' }), PRICES, BLANK, AT);
    expect(first.graceEndsAt).toBe(new Date((AT + BILLING_GRACE_SECONDS) * 1000).toISOString());
    const later = stateFromSubscription(
      subscription({ status: 'past_due' }),
      PRICES,
      first,
      AT + 99,
    );
    expect(later.graceEndsAt).toBe(first.graceEndsAt);
    expect(stateFromSubscription(subscription(), PRICES, first, AT).graceEndsAt).toBeNull();
  });

  it('keeps the tier and interval it had for a Price not sold here, and has no seats without an item', () => {
    const before = { ...BLANK, tier: 'starter' as const, interval: 'month' as const };
    const unknown = subscription();
    const [item] = unknown.items.data;
    if (item !== undefined) {
      item.price = { id: 'price_retired' };
    }
    expect(stateFromSubscription(unknown, PRICES, before, AT)).toMatchObject({
      tier: 'starter',
      interval: 'month',
    });
    expect(
      stateFromSubscription(subscription({ items: { data: [] } }), PRICES, before, AT),
    ).toMatchObject({ tier: 'starter', paidSeats: null, paidFieldSeats: null, periodEnd: null });
  });

  it('holds Stripe’s trial end as the period end while the subscription is on its trial, and the item’s period after', () => {
    const trialEnd = AT + 2 * SECONDS_PER_DAY;
    const trialing = stateFromSubscription(
      subscription({ status: 'trialing', trial_end: trialEnd }),
      PRICES,
      BLANK,
      AT,
    );
    expect(trialing.periodEnd).toBe(new Date(trialEnd * 1000).toISOString());
    const paid = stateFromSubscription(
      subscription({ status: 'active', trial_end: trialEnd }),
      PRICES,
      trialing,
      AT,
    );
    expect(paid.periodEnd).toBe(new Date((AT + SECONDS_PER_DAY) * 1000).toISOString());
  });

  it('reads an ending from the moment Stripe names, with its flag left false', () => {
    const periodEnd = AT + SECONDS_PER_DAY;
    const read = (overrides: Partial<StripeSubscription>) =>
      stateFromSubscription(subscription(overrides), PRICES, BLANK, AT);
    expect(read({ cancel_at: periodEnd })).toMatchObject({
      cancelAtPeriodEnd: true,
      periodEnd: iso(periodEnd),
    });
    // Sooner than the period, it is when the subscription ends.
    expect(read({ cancel_at: periodEnd - 60 })).toMatchObject({
      cancelAtPeriodEnd: true,
      periodEnd: iso(periodEnd - 60),
    });
    // After it, the subscription renews first.
    expect(read({ cancel_at: periodEnd + 60 })).toMatchObject({
      cancelAtPeriodEnd: false,
      periodEnd: iso(periodEnd),
    });
    expect(read({ cancel_at: null })).toMatchObject({ cancelAtPeriodEnd: false });
    const trialEnd = AT + 2 * SECONDS_PER_DAY;
    expect(read({ status: 'trialing', trial_end: trialEnd, cancel_at: trialEnd })).toMatchObject({
      cancelAtPeriodEnd: true,
      periodEnd: iso(trialEnd),
    });
  });

  it('names the fields a reading changed', () => {
    const state = stateFromSubscription(subscription(), PRICES, BLANK, AT);
    expect(driftBetween(state, state)).toEqual([]);
    expect(driftBetween(state, { ...state, paidSeats: 5, status: 'past_due' })).toEqual([
      'status',
      'paidSeats',
    ]);
  });
});

/** A Pro organization with nothing else set, and `overrides`. */
function state(overrides: Partial<StandingInput>): StandingInput {
  return { tier: 'pro', trialEndsAt: null, status: null, graceEndsAt: null, ...overrides };
}

describe('standingOf', () => {
  const NOW = '2026-11-13T00:00:00.000Z';
  const LATER = '2026-12-01T00:00:00.000Z';
  const EARLIER = '2026-11-01T00:00:00.000Z';

  it('bills nobody without a tier, whatever the rest says', () => {
    expect(standingOf(state({ tier: null, status: 'unpaid' }), NOW)).toBe('unbilled');
  });

  it('is active paid up or on Stripe’s trial, and on a tier the operator set with no trial', () => {
    expect(standingOf(state({ status: 'active' }), NOW)).toBe('active');
    expect(standingOf(state({ status: 'trialing' }), NOW)).toBe('active');
    expect(standingOf(state({}), NOW)).toBe('active');
  });

  it('is on the trial while it runs, and read-only once it ends unsubscribed', () => {
    expect(standingOf(state({ trialEndsAt: LATER }), NOW)).toBe('trial');
    expect(standingOf(state({ trialEndsAt: EARLIER }), NOW)).toBe('trial_ended');
  });

  it('is on the Free plan with no live subscription, whatever its old trial says', () => {
    expect(standingOf(state({ tier: 'free' }), NOW)).toBe('free');
    expect(standingOf(state({ tier: 'free', trialEndsAt: EARLIER }), NOW)).toBe('free');
    expect(standingOf(state({ tier: 'free', status: 'incomplete_expired' }), NOW)).toBe('free');
    // A subscription governs a Free organization the moment it is live.
    expect(standingOf(state({ tier: 'free', status: 'active' }), NOW)).toBe('active');
    // A subscription that ended keeps the canceled rule, not the Free plan.
    expect(standingOf(state({ tier: 'free', status: 'canceled' }), NOW)).toBe('cancelled');
  });

  it('keeps working past due until the grace period ends, then is overdue', () => {
    expect(standingOf(state({ status: 'past_due', graceEndsAt: LATER }), NOW)).toBe('grace');
    expect(standingOf(state({ status: 'past_due', graceEndsAt: EARLIER }), NOW)).toBe('overdue');
    expect(standingOf(state({ status: 'past_due' }), NOW)).toBe('overdue');
  });

  it('is overdue unpaid or paused, and canceled once the subscription ends', () => {
    expect(standingOf(state({ status: 'unpaid', trialEndsAt: LATER }), NOW)).toBe('overdue');
    expect(standingOf(state({ status: 'paused' }), NOW)).toBe('overdue');
    expect(standingOf(state({ status: 'canceled' }), NOW)).toBe('cancelled');
    expect(standingOf(state({ status: 'incomplete_expired' }), NOW)).toBe('overdue');
  });

  it('lets the organization’s own trial govern a subscription that never began or already ended', () => {
    expect(standingOf(state({ status: 'incomplete', trialEndsAt: LATER }), NOW)).toBe('trial');
    expect(standingOf(state({ status: 'canceled', trialEndsAt: LATER }), NOW)).toBe('trial');
    expect(standingOf(state({ status: 'incomplete', trialEndsAt: EARLIER }), NOW)).toBe('overdue');
  });
});

describe('subscriptionGoverns', () => {
  it('is a live subscription — on its trial, paid up, past due, unpaid, or paused — and not one that ended or never began', () => {
    expect(
      (['trialing', 'active', 'past_due', 'unpaid', 'paused'] as const).map((status) =>
        subscriptionGoverns(status),
      ),
    ).toEqual([true, true, true, true, true]);
    expect(
      ([null, 'incomplete', 'incomplete_expired', 'canceled'] as const).map((status) =>
        subscriptionGoverns(status),
      ),
    ).toEqual([false, false, false, false]);
  });
});

/** Thirty days of keeping after a moment, in seconds. */
const keep = (seconds: number): string =>
  new Date((seconds + BILLING_CANCELLED_KEEP_DAYS * SECONDS_PER_DAY) * 1000).toISOString();
/** The moment `offset` days from AT. */
const day = (offset: number): string =>
  new Date((AT + offset * SECONDS_PER_DAY) * 1000).toISOString();

describe('keptUntil', () => {
  it('is thirty days after the end, and nothing before one', () => {
    expect(keptUntil({ endedAt: null, trialEndsAt: day(5) })).toBeNull();
    expect(keptUntil({ endedAt: ISO_AT, trialEndsAt: null })).toBe(keep(AT));
  });

  it('counts from whichever ended last: the subscription or the trial', () => {
    // Canceled during the trial: the trial's remaining days still count.
    expect(keptUntil({ endedAt: ISO_AT, trialEndsAt: day(10) })).toBe(
      keep(AT + 10 * SECONDS_PER_DAY),
    );
    // A trial that ended earlier changes nothing.
    expect(keptUntil({ endedAt: ISO_AT, trialEndsAt: day(-3) })).toBe(keep(AT));
  });
});

/** A moment as Unix seconds. */
function at(moment: string): number {
  return Date.parse(moment) / 1000;
}

describe('renewalToRemindOf', () => {
  const RENEWS = '2027-06-15T09:30:00.000Z';
  const began = at('2025-06-15T09:30:00.000Z');
  const yearly = { ...BLANK, status: 'active', interval: 'year', periodEnd: RENEWS } as const;
  /** `days` before the renewal, to the second. */
  const before = (days: number): number => at(RENEWS) - days * SECONDS_PER_DAY;

  it('is the end of a yearly period from four weeks before it until it is past', () => {
    expect(renewalToRemindOf(yearly, began, null, before(RENEWAL_REMINDER_DAYS) - 1)).toBeNull();
    expect(renewalToRemindOf(yearly, began, null, before(RENEWAL_REMINDER_DAYS))).toBe(
      '2027-06-15',
    );
    expect(renewalToRemindOf(yearly, began, null, at(RENEWS) - 1)).toBe('2027-06-15');
    expect(renewalToRemindOf(yearly, began, null, at(RENEWS))).toBeNull();
  });

  it('is told once for each renewal: last year’s reminder does not stand for this one', () => {
    expect(renewalToRemindOf(yearly, began, '2027-06-15', before(20))).toBeNull();
    expect(renewalToRemindOf(yearly, began, '2026-06-15', before(20))).toBe('2027-06-15');
  });

  it('is the anniversary of a monthly plan’s start, not the end of its month', () => {
    const monthly = { ...yearly, interval: 'month' } as const;
    // Thirty days into a month whose period ends in two: the year is what counts.
    const autumn = { ...monthly, periodEnd: '2026-10-15T09:30:00.000Z' };
    expect(renewalToRemindOf(autumn, began, null, at('2026-10-13T03:00:00.000Z'))).toBeNull();
    const may = { ...monthly, periodEnd: '2027-06-15T09:30:00.000Z' };
    expect(renewalToRemindOf(may, began, null, at('2027-05-20T03:00:00.000Z'))).toBe('2027-06-15');
    // Over the turn of the year, the next one is next year's.
    const newYear = at('2025-01-10T00:00:00.000Z');
    expect(renewalToRemindOf(monthly, newYear, null, at('2026-12-20T03:00:00.000Z'))).toBe(
      '2027-01-10',
    );
    // Begun this month: its first anniversary is eleven months off, not today.
    expect(renewalToRemindOf(monthly, newYear, null, newYear)).toBeNull();
  });

  it('puts the anniversary of February 29 on the 28th of a year that has none', () => {
    const monthly = { ...yearly, interval: 'month' } as const;
    const leapDay = at('2028-02-29T12:00:00.000Z');
    expect(renewalToRemindOf(monthly, leapDay, null, at('2029-02-10T03:00:00.000Z'))).toBe(
      '2029-02-28',
    );
    expect(renewalToRemindOf(monthly, leapDay, null, at('2032-02-10T03:00:00.000Z'))).toBe(
      '2032-02-29',
    );
  });

  it('is nothing for a plan that is ending, or is not paid up', () => {
    const near = before(20);
    expect(renewalToRemindOf({ ...yearly, cancelAtPeriodEnd: true }, began, null, near)).toBeNull();
    for (const status of ['trialing', 'past_due', 'unpaid', 'paused', 'canceled', null] as const) {
      expect(renewalToRemindOf({ ...yearly, status }, began, null, near)).toBeNull();
    }
    expect(renewalToRemindOf({ ...yearly, interval: null }, began, null, near)).toBeNull();
    expect(renewalToRemindOf({ ...yearly, periodEnd: null }, began, null, near)).toBeNull();
  });
});

describe('isNightlyRun', () => {
  it('is the first five-minute run at or after the hour, once a day', () => {
    const midnight = 1_799_971_200 - (1_799_971_200 % SECONDS_PER_DAY);
    const start = midnight + BILLING_RECONCILE_HOUR_UTC * SECONDS_PER_HOUR;
    expect(isNightlyRun(start)).toBe(true);
    expect(isNightlyRun(start + CRON_INTERVAL_SECONDS - 1)).toBe(true);
    expect(isNightlyRun(start + CRON_INTERVAL_SECONDS)).toBe(false);
    expect(isNightlyRun(start - 1)).toBe(false);
    expect(isNightlyRun(start + SECONDS_PER_DAY)).toBe(true);
  });
});
