// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BILLING_RECONCILE_HOUR_UTC,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  RENEWAL_REMINDER_DAYS,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
} from '../shared/constants.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { createUser } from '../worker/db/users.ts';
import { loadConfig } from '../worker/env.ts';
import { scheduledFor } from '../worker/index.ts';
import {
  as,
  billingWorker,
  heldSubscription,
  seedPrice,
  seedSubscription,
  stripeRequests,
  stripeToken,
  type Subscribed,
  subscribedTenant,
} from './billing/worker.ts';
import { TEST_ORIGIN, TEST_STRIPE } from './fixtures.ts';
import { apiClient, login } from './helpers.ts';
import { freshStart, type IdentityWorker, linkIn, type SentMail, statusOf } from './identity.ts';
import { createTenant, type Tenant } from './tenancy.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { FakeSubscription } from './billing/fake-stripe.ts';

// The reminder that a plan renews for another year, on the nightly run through
// the real Worker with Stripe answered by its test double and mail by a
// recorder: the owner and the organization-wide admins are told once, at the
// address each has confirmed, when the yearly mark is four weeks away or less —
// the end of a yearly plan's period, or a monthly plan's anniversary — with
// what the seats now paid for cost by their own Prices, and how to cancel. A
// subscription that is ending, or not paid up, has no renewal to be told of; a
// night whose mail did not go is made up for by the next; and one
// organization's reminder names and marks no other. The nights are fixed ones,
// years ahead, so that no test depends on the day it runs.

const PASSWORD = 'renewal phrase for these tests';
/** A night's run at the reconciliation hour, and the moment of the renewal it looks ahead to. */
const NIGHT = Date.UTC(2031, 4, 20, BILLING_RECONCILE_HOUR_UTC) / MILLISECONDS_PER_SECOND;
const RENEWS = Date.UTC(2031, 5, 12, 15) / MILLISECONDS_PER_SECOND;
const RENEWAL_DAY = '2031-06-12';
const YEAR_BEFORE = Date.UTC(2030, 5, 12, 15) / MILLISECONDS_PER_SECOND;
const { prices } = TEST_STRIPE;

let worker: IdentityWorker;

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

type Items = FakeSubscription['items']['data'];

/** One item of a subscription in the year (or month) that ends at `end`. */
function itemOn(price: string, quantity: number, end = RENEWS): Items[number] {
  return {
    id: `si_${stripeToken()}`,
    quantity,
    price: { id: price },
    current_period_start: YEAR_BEFORE,
    current_period_end: end,
  };
}

/** A subscribed organization, its subscription as Stripe holds it on NIGHT: yearly, renewing on RENEWS. */
async function renewing(
  overrides: Partial<FakeSubscription> = {},
  items: Items = [itemOn(prices.pro.year, 3)],
): Promise<Subscribed> {
  const subscribed = await subscribedTenant(worker, PASSWORD, { price: prices.pro.year });
  await seedSubscription({
    ...(await heldSubscription(subscribed.subscriptionId)),
    start_date: YEAR_BEFORE,
    items: { object: 'list', data: items },
    ...overrides,
  });
  return subscribed;
}

/** The nightly run for one organization, `later` days after NIGHT. */
async function nightly(tenant: Tenant, later = 0, through = worker): Promise<void> {
  expect(
    await scheduledFor(through.env, tenant.organizationId, NIGHT + later * SECONDS_PER_DAY),
  ).toBe(true);
}

/** The day the organization's managers were last reminded of, as stored. */
async function remindedFor(tenant: Tenant): Promise<unknown> {
  const row = await env.DB.prepare('SELECT renewal_reminded_for FROM organizations WHERE id = ?1')
    .bind(tenant.organizationId)
    .first<{ renewal_reminded_for: string | null }>();
  return row?.renewal_reminded_for;
}

/** What the organization's audit log says of reminders. */
async function reminders(tenant: Tenant): Promise<string[]> {
  const { events } = await apiClient(tenant.cookie)<{ events: AuditEvent[] }>(
    '/api/audit?action=renewal_reminder_sent',
  );
  return events.map((event) => `${event.actorUsername}: ${event.detail}`);
}

/** The address the tenant's owner has confirmed. */
async function ownerAddress(tenant: Tenant): Promise<string> {
  const row = await env.DB.prepare('SELECT email FROM user_emails WHERE user_id = ?1')
    .bind(tenant.ownerId)
    .first<{ email: string }>();
  return row?.email ?? '';
}

interface Colleague {
  readonly role: 'admin' | 'user';
  readonly confirmed: boolean;
  readonly clientScope?: string;
}

/** Someone else in the tenant's organization; their address. */
async function colleague(tenant: Tenant, person: Colleague): Promise<string> {
  const username = `renewal-${stripeToken()}`;
  const email = `${username}@tenant.test`;
  await createUser(env.DB, tenant.organizationId, {
    username,
    email,
    emailVerified: person.confirmed,
    role: person.role,
    passwordHash: await hashPassword(PASSWORD),
    mustChangePassword: false,
    clientScope: person.clientScope ?? null,
    invitedBy: null,
  });
  return email;
}

function recipients(mails: readonly SentMail[]): string[] {
  return mails.map((mail) => mail.to).toSorted();
}

describe('the renewal reminder', () => {
  it('tells the owner and the organization-wide admins, at confirmed addresses, once for two nights', async () => {
    const { tenant, subscriptionId } = await renewing({}, [
      itemOn(prices.pro.year, 3),
      itemOn(prices.field.year, 2),
    ]);
    const admin = await colleague(tenant, { role: 'admin', confirmed: true });
    await colleague(tenant, { role: 'admin', confirmed: false });
    await colleague(tenant, { role: 'user', confirmed: true });
    const { client } = await tenant.api<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Harbor Co' } },
      HTTP_STATUS.CREATED,
    );
    await colleague(tenant, { role: 'admin', confirmed: true, clientScope: client.id });
    // A visit to Stripe from the app tells the run where the app is.
    expect(
      await statusOf(as(worker, tenant.cookie, '/api/organization/billing/portal', 'POST')),
    ).toBe(HTTP_STATUS.OK);
    const setup = await stripeRequests(`/v1/subscriptions/${subscriptionId}`);

    await nightly(tenant);
    expect(recipients(worker.mails)).toEqual([admin, await ownerAddress(tenant)].toSorted());
    const [mail] = worker.mails;
    expect(mail?.subject).toContain('renews on June 12, 2031');
    // Three staff seats at $250 and two field seats at $60 a year.
    expect(mail?.text).toContain(
      'The renewal costs $870.00 before tax, for the 3 staff seats and 2 field seats you pay for now.',
    );
    expect(mail?.text).toContain('press Cancel subscription');
    expect(linkIn(mail)).toBe(`${TEST_ORIGIN}/billing`);
    expect(await remindedFor(tenant)).toBe(RENEWAL_DAY);
    const { appName } = loadConfig(worker.env);
    expect(await reminders(tenant)).toEqual([
      `${appName}: renews on ${RENEWAL_DAY}; mailed to 2 people`,
    ]);

    await nightly(tenant, 1);
    expect(worker.mails).toHaveLength(2);
    expect(await reminders(tenant)).toHaveLength(1);
    // Each night read the subscription once, for the reconciliation and this alike.
    expect(await stripeRequests(`/v1/subscriptions/${subscriptionId}`)).toHaveLength(
      setup.length + 2,
    );
  });

  it('leaves out an address that only another account has confirmed', async () => {
    const { tenant } = await renewing();
    // Two accounts had one address when claims began (migration 0108), and the
    // one that manages nothing confirmed it.
    const address = await colleague(tenant, { role: 'admin', confirmed: false });
    const elsewhere = await colleague(tenant, { role: 'user', confirmed: true });
    await env.DB.batch([
      env.DB.prepare('DELETE FROM user_emails WHERE email = ?1').bind(address),
      env.DB.prepare('UPDATE user_emails SET email = ?1 WHERE email = ?2').bind(address, elsewhere),
    ]);
    await nightly(tenant);
    expect(recipients(worker.mails)).toEqual([await ownerAddress(tenant)]);
  });

  it('waits until the renewal is four weeks away, and looks at night only', async () => {
    const { tenant } = await renewing({}, [
      itemOn(prices.pro.year, 1, NIGHT + (RENEWAL_REMINDER_DAYS + 1) * SECONDS_PER_DAY),
    ]);
    await nightly(tenant);
    await scheduledFor(
      worker.env,
      tenant.organizationId,
      NIGHT + SECONDS_PER_DAY - SECONDS_PER_HOUR,
    );
    expect(worker.mails).toEqual([]);
    await nightly(tenant, 1);
    expect(worker.mails).toHaveLength(1);
    // Nobody has been to Stripe from the app: the words say where to go, without a link.
    expect(worker.mails[0]?.text).toContain('go to Settings, then Billing');
    expect(worker.mails[0]?.text).not.toContain('http');
  });

  it('counts a monthly plan’s years from the day it began', async () => {
    // Its month ends in a week either way; only one of the two has a year ending soon.
    const week = NIGHT + 7 * SECONDS_PER_DAY;
    const monthly = [itemOn(prices.pro.month, 2, week)];
    const { tenant } = await renewing({}, monthly);
    const { tenant: midYear } = await renewing(
      { start_date: Date.UTC(2030, 10, 27) / MILLISECONDS_PER_SECOND },
      monthly,
    );
    await nightly(midYear);
    expect(worker.mails).toEqual([]);
    await nightly(tenant);
    expect(worker.mails).toHaveLength(1);
    expect(worker.mails[0]?.text).toContain('on June 12, 2031 it starts another year');
    expect(worker.mails[0]?.text).toContain('Each month costs $50.00 before tax');
    expect(await remindedFor(tenant)).toBe(RENEWAL_DAY);
  });

  it('leaves the amount out where a Price is not a flat one, and names the support address', async () => {
    const tiered = `price_${stripeToken()}tiered`;
    await seedPrice({
      id: tiered,
      object: 'price',
      currency: 'usd',
      unit_amount: null,
      recurring: { interval: 'year', interval_count: 1 },
    });
    const { tenant } = await renewing({}, [itemOn(tiered, 3)]);
    const selling = billingWorker({
      STRIPE_PRICES: JSON.stringify({ pro: { year: tiered } }),
      PLAN_POLICY: JSON.stringify({
        ...loadConfig(env).policy,
        supportEmail: 'help@northwind.example',
      }),
    });
    await nightly(tenant, 0, selling);
    expect(selling.mails).toHaveLength(1);
    expect(selling.mails[0]?.text).toContain('billed yearly');
    expect(selling.mails[0]?.text).not.toContain('before tax');
    expect(selling.mails[0]?.text).toContain('Write to help@northwind.example.');
  });

  it('says nothing of a subscription that is ending, has ended, or is not paid up', async () => {
    const ended: Partial<FakeSubscription>[] = [
      { cancel_at_period_end: true },
      { cancel_at: RENEWS },
      { status: 'canceled', ended_at: NIGHT - SECONDS_PER_HOUR },
      { status: 'past_due' },
      { status: 'trialing', trial_end: RENEWS },
    ];
    for (const overrides of ended) {
      const { tenant } = await renewing(overrides);
      await nightly(tenant);
      expect({
        overrides,
        day: await remindedFor(tenant),
        rows: await reminders(tenant),
      }).toEqual({ overrides, day: null, rows: [] });
    }
    expect(worker.mails.filter((mail) => mail.subject.includes('renews'))).toEqual([]);
  });

  it('writes nothing while no mail goes out, and tries again the next night', async () => {
    const { tenant } = await renewing();
    const mailless = billingWorker({ MAIL_FROM: '', SELF_SIGNUP: 'off' });
    const refusing = billingWorker({
      EMAIL: { send: async () => await Promise.reject(new Error('The sender is not verified')) },
    });
    await nightly(tenant, 0, mailless);
    expect(await remindedFor(tenant)).toBeNull();
    await nightly(tenant, 1, refusing);
    expect(await remindedFor(tenant)).toBeNull();
    expect(await reminders(tenant)).toEqual([]);
    await nightly(tenant, 2);
    expect(recipients(worker.mails)).toEqual([await ownerAddress(tenant)]);
    expect(await reminders(tenant)).toHaveLength(1);
  });

  it('mails nobody, and marks nothing, until someone who may cancel has a confirmed address', async () => {
    const { tenant } = await renewing();
    const confirm = async (at: string | null) =>
      await env.DB.prepare('UPDATE user_emails SET verified_at = ?2 WHERE user_id = ?1')
        .bind(tenant.ownerId, at)
        .run();
    await confirm(null);
    await nightly(tenant);
    expect(worker.mails).toEqual([]);
    expect(await remindedFor(tenant)).toBeNull();
    await confirm('2031-05-21T00:00:00.000Z');
    await nightly(tenant, 1);
    expect(recipients(worker.mails)).toEqual([await ownerAddress(tenant)]);
  });

  it('keeps organizations apart, and leaves one without a subscription alone', async () => {
    const { tenant } = await renewing();
    const { tenant: neighbor } = await renewing();
    const free = await createTenant(`renewal-free-${stripeToken()}`, PASSWORD, { tier: 'free' });
    await nightly(free);
    await nightly(tenant);
    expect(recipients(worker.mails)).toEqual([await ownerAddress(tenant)]);
    expect(await remindedFor(neighbor)).toBeNull();
    expect(await reminders(neighbor)).toEqual([]);
    await nightly(neighbor);
    expect(recipients(worker.mails)).toEqual(
      [await ownerAddress(tenant), await ownerAddress(neighbor)].toSorted(),
    );
  });
});
