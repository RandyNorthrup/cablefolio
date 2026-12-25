// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { STRIPE_API_VERSION } from '../../shared/constants.ts';
import { formEncode, stripeClient, StripeFailure } from './stripe.ts';
import type { Fetcher } from '../auth/oidc.ts';

// The fetch-based Stripe client against a stub fetch: Stripe's bracketed form
// encoding, the key and the pinned version on every request, the idempotency
// key on a change, each call's path, replies read through their schemas, and
// Stripe's refusals and unreadable replies turned into a StripeFailure carrying
// Stripe's own words.

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

function stub(reply: unknown, status = 200): { sent: Sent[]; fetcher: Fetcher } {
  const sent: Sent[] = [];
  const fetcher = async (input: string, init?: RequestInit): Promise<Response> => {
    sent.push({
      url: input,
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: typeof init?.body === 'string' ? init.body : '',
    });
    return await Promise.resolve(
      typeof reply === 'string'
        ? new Response(reply, { status })
        : Response.json(reply, { status }),
    );
  };
  return { sent, fetcher };
}

const SUBSCRIPTION = {
  id: 'sub_1',
  customer: 'cus_1',
  status: 'active',
  start_date: 1,
  cancel_at_period_end: false,
  ended_at: null,
  items: {
    data: [
      {
        id: 'si_1',
        quantity: 3,
        price: { id: 'price_pro' },
        current_period_start: 1,
        current_period_end: 2,
      },
    ],
  },
};

describe('formEncode', () => {
  it('writes nested objects and lists in brackets and leaves absent values out', () => {
    expect(
      decodeURIComponent(
        formEncode({
          mode: 'subscription',
          line_items: [{ price: 'price_pro', quantity: 3 }],
          subscription_data: { metadata: { organization_id: 'org' }, trial_period_days: undefined },
          automatic_tax: { enabled: true },
          skipped: undefined,
        }),
      ),
    ).toBe(
      'mode=subscription&line_items[0][price]=price_pro&line_items[0][quantity]=3&subscription_data[metadata][organization_id]=org&automatic_tax[enabled]=true',
    );
  });
});

describe('stripeClient', () => {
  it('sends the key, the pinned version, and the form to each endpoint', async () => {
    const { sent, fetcher } = stub({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });
    const client = stripeClient({
      secretKey: 'sk_test_unit',
      fetcher,
      baseUrl: 'https://stripe.test',
    });
    expect(await client.createCheckoutSession({ mode: 'subscription' })).toEqual({
      id: 'cs_1',
      url: 'https://checkout.stripe.com/c/pay/cs_1',
    });
    await client.createPortalSession({ customer: 'cus_1' });
    expect(sent.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST https://stripe.test/v1/checkout/sessions',
      'POST https://stripe.test/v1/billing_portal/sessions',
    ]);
    expect(sent[0]?.headers).toMatchObject({
      authorization: 'Bearer sk_test_unit',
      'stripe-version': STRIPE_API_VERSION,
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(sent[0]?.headers['idempotency-key']).toBeUndefined();
    expect(sent[0]?.body).toBe('mode=subscription');
  });

  it('reads a subscription, previews an invoice, and changes a subscription once per key', async () => {
    const { sent, fetcher } = stub(SUBSCRIPTION);
    const client = stripeClient({ secretKey: 'sk_test_unit', fetcher });
    const read = await client.getSubscription('sub/1');
    expect(read.items.data[0]?.quantity).toBe(3);
    expect(sent[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.stripe.com/v1/subscriptions/sub%2F1',
      body: '',
    });
    expect(sent[0]?.headers['content-type']).toBeUndefined();
    await client.updateSubscription('sub_1', { proration_behavior: 'none' }, 'seats-1');
    expect(sent[1]?.headers['idempotency-key']).toBe('seats-1');
    const preview = stub({ amount_due: 1250, total: 1250, currency: 'usd', lines: {} });
    expect(
      await stripeClient({ secretKey: 'sk_test_unit', fetcher: preview.fetcher }).previewInvoice({
        subscription: 'sub_1',
      }),
    ).toEqual({ amount_due: 1250, total: 1250, currency: 'usd' });
    expect(preview.sent[0]?.url).toBe('https://api.stripe.com/v1/invoices/create_preview');
  });

  it('reads a Price by its id, and refuses one without its amount and interval', async () => {
    const price = {
      id: 'price_pro',
      object: 'price',
      currency: 'usd',
      unit_amount: 1500,
      recurring: { interval: 'month', interval_count: 1 },
      product: 'prod_1',
    };
    const { sent, fetcher } = stub(price);
    expect(await stripeClient({ secretKey: 'sk', fetcher }).getPrice('price/pro')).toEqual({
      id: 'price_pro',
      currency: 'usd',
      unit_amount: 1500,
      recurring: { interval: 'month', interval_count: 1 },
    });
    expect(sent[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.stripe.com/v1/prices/price%2Fpro',
    });
    const bare = stub({ id: 'price_pro', currency: 'usd' });
    await expect(
      stripeClient({ secretKey: 'sk', fetcher: bare.fetcher }).getPrice('price_pro'),
    ).rejects.toThrow(/could not be read/u);
  });

  it('reaches Stripe with the global fetch unless it is given another', async () => {
    const { sent, fetcher } = stub({ id: 'bps_1', url: 'https://billing.stripe.com/p/session/1' });
    vi.stubGlobal('fetch', fetcher);
    try {
      await stripeClient({ secretKey: 'sk_test_unit' }).createPortalSession({ customer: 'cus_1' });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(sent[0]?.url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
  });

  it('turns a refusal into Stripe’s own words and code, and an unreadable reply into a failure', async () => {
    const refused = stub({ error: { message: 'No such customer', code: 'resource_missing' } }, 404);
    const failure = await stripeClient({ secretKey: 'sk', fetcher: refused.fetcher })
      .createPortalSession({ customer: 'cus_gone' })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StripeFailure);
    expect(failure).toMatchObject({
      status: 404,
      message: 'No such customer',
      stripeCode: 'resource_missing',
    });
    const bare = stub('<html>bad gateway</html>', 502);
    await expect(
      stripeClient({ secretKey: 'sk', fetcher: bare.fetcher }).getSubscription('sub_1'),
    ).rejects.toMatchObject({ status: 502, message: 'Stripe answered 502', stripeCode: null });
    const unreadable = stub({ id: 'sub_1' });
    await expect(
      stripeClient({ secretKey: 'sk', fetcher: unreadable.fetcher }).getSubscription('sub_1'),
    ).rejects.toThrow(/could not be read/u);
  });
});
