// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { nowSeconds } from '../worker/db/time.ts';
import {
  billingWorker,
  deliver,
  stripeEvent,
  stripeToken,
  subscribedTenant,
  subscriptionObject,
} from './billing/worker.ts';
import { login } from './helpers.ts';
import { freshStart, type IdentityWorker } from './identity.ts';
import { createTenant } from './tenancy.ts';

// The Stripe webhook keeps organizations apart. It is public, like the
// providers' callback, so its isolation is its own suite rather than a case of
// test/isolation.test.ts: an event is filed under the organization holding its
// subscription or its customer, and a name in its metadata or its Checkout
// reference never moves a customer from one organization to another, bills the
// installation's own organization, or writes anything for an organization no
// Stripe object of it names.

const PASSWORD = 'isolation phrase for billing';

let worker: IdentityWorker;

beforeAll(async () => {
  worker = billingWorker();
  // The installation's owner signs in first, as a fresh install's first sign-in seeds it.
  await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

/** What an organization holds of a subscription. */
async function billingOf(organizationId: string): Promise<Record<string, unknown>> {
  return (
    (await env.DB.prepare(
      `SELECT plan_tier, stripe_customer_id, stripe_subscription_id, subscription_status, paid_seats
       FROM organizations WHERE id = ?1`,
    )
      .bind(organizationId)
      .first()) ?? {}
  );
}

async function outcome(response: Response): Promise<string> {
  const { outcome: answered } = await response.json<{ outcome: string }>();
  return answered;
}

describe('the Stripe webhook between organizations', () => {
  it('files an event under the organization holding its subscription, whatever its metadata names', async () => {
    const own = await subscribedTenant(worker, PASSWORD, { quantity: 2 });
    const other = await createTenant(`other-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    const before = await billingOf(other.organizationId);
    const response = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.updated',
        created: nowSeconds() + 5,
        object: subscriptionObject({
          id: own.subscriptionId,
          customer: own.customer,
          quantity: 9,
          organizationId: other.organizationId,
        }),
      }),
    );
    expect(await outcome(response)).toBe('applied');
    expect(await billingOf(own.tenant.organizationId)).toMatchObject({ paid_seats: 9 });
    expect(await billingOf(other.organizationId)).toEqual(before);
  });

  it('never moves a customer to the organization a Checkout reference or metadata names', async () => {
    const own = await subscribedTenant(worker, PASSWORD);
    const other = await createTenant(`other-${stripeToken()}`, PASSWORD, { tier: 'pro' });
    const checkout = await deliver(
      worker,
      stripeEvent({
        type: 'checkout.session.completed',
        object: {
          id: `cs_${stripeToken()}`,
          mode: 'subscription',
          customer: own.customer,
          subscription: `sub_${stripeToken()}`,
          client_reference_id: other.organizationId,
        },
      }),
    );
    expect(await outcome(checkout)).toBe('ignored');
    expect(await billingOf(other.organizationId)).toMatchObject({
      stripe_customer_id: null,
      stripe_subscription_id: null,
    });
    // A subscription of another customer naming an organization that already
    // has its own.
    const named = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.created',
        object: subscriptionObject({
          id: `sub_${stripeToken()}`,
          customer: `cus_${stripeToken()}`,
          organizationId: own.tenant.organizationId,
        }),
      }),
    );
    expect(await outcome(named)).toBe('ignored');
    expect(await billingOf(own.tenant.organizationId)).toMatchObject({
      stripe_customer_id: own.customer,
      stripe_subscription_id: own.subscriptionId,
    });
  });

  it('never bills the installation’s own organization, whatever an event names', async () => {
    const token = stripeToken();
    const named = [
      stripeEvent({
        type: 'checkout.session.completed',
        object: {
          id: `cs_${token}`,
          mode: 'subscription',
          customer: `cus_${token}`,
          subscription: `sub_${token}`,
          client_reference_id: DEFAULT_ORGANIZATION_ID,
        },
      }),
      stripeEvent({
        type: 'customer.subscription.created',
        object: subscriptionObject({
          id: `sub_${token}`,
          customer: `cus_${token}`,
          organizationId: DEFAULT_ORGANIZATION_ID,
        }),
      }),
    ];
    for (const event of named) {
      expect(await outcome(await deliver(worker, event))).toBe('ignored');
    }
    expect(await billingOf(DEFAULT_ORGANIZATION_ID)).toEqual({
      plan_tier: null,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      subscription_status: null,
      paid_seats: null,
    });
  });

  it('writes nothing for a customer no organization holds, or an invoice of one', async () => {
    const token = stripeToken();
    const stranger = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.updated',
        object: subscriptionObject({ id: `sub_${token}`, customer: `cus_${token}` }),
      }),
    );
    expect(await outcome(stranger)).toBe('ignored');
    const invoice = await deliver(
      worker,
      stripeEvent({
        type: 'invoice.payment_failed',
        object: { customer: `cus_${token}`, amount_due: 100, amount_paid: 0, currency: 'usd' },
      }),
    );
    expect(await outcome(invoice)).toBe('ignored');
    const { n } = (await env.DB.prepare(
      'SELECT count(*) AS n FROM organizations WHERE stripe_customer_id = ?1',
    )
      .bind(`cus_${token}`)
      .first<{ n: number }>()) ?? { n: -1 };
    expect(n).toBe(0);
  });

  it('ignores an event of an organization’s old subscription while its new one is live', async () => {
    const own = await subscribedTenant(worker, PASSWORD, { quantity: 3 });
    const old = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.deleted',
        created: nowSeconds() + 5,
        object: subscriptionObject({
          id: `sub_${stripeToken()}`,
          customer: own.customer,
          status: 'canceled',
          endedAt: nowSeconds(),
        }),
      }),
    );
    expect(await outcome(old)).toBe('ignored');
    expect(await billingOf(own.tenant.organizationId)).toMatchObject({
      stripe_subscription_id: own.subscriptionId,
      subscription_status: 'active',
      paid_seats: 3,
    });
  });

  it('never hands an organization whose subscription ended to another customer its metadata names it under', async () => {
    const own = await subscribedTenant(worker, PASSWORD);
    const ended = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.deleted',
        created: nowSeconds() + 5,
        object: subscriptionObject({
          id: own.subscriptionId,
          customer: own.customer,
          status: 'canceled',
          endedAt: nowSeconds(),
        }),
      }),
    );
    expect(await outcome(ended)).toBe('applied');
    const stranger = await deliver(
      worker,
      stripeEvent({
        type: 'customer.subscription.created',
        created: nowSeconds() + 10,
        object: subscriptionObject({
          id: `sub_${stripeToken()}`,
          customer: `cus_${stripeToken()}`,
          organizationId: own.tenant.organizationId,
        }),
      }),
    );
    expect(await outcome(stranger)).toBe('ignored');
    expect(await billingOf(own.tenant.organizationId)).toMatchObject({
      stripe_customer_id: own.customer,
      stripe_subscription_id: own.subscriptionId,
      subscription_status: 'canceled',
    });
  });
});
