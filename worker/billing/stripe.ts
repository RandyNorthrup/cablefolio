// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  STRIPE_API_BASE,
  STRIPE_API_VERSION,
  STRIPE_FETCH_TIMEOUT_MS,
} from '../../shared/constants.ts';
import { subscriptionStatusSchema } from '../../shared/schemas/organization.ts';
import type { Fetcher } from '../auth/oidc.ts';

// A small Stripe client over `fetch`: the six calls billing makes, with
// Stripe's form encoding, the pinned API version, a timeout, and an idempotency
// key on the writes that spend money. No SDK: Stripe's own pulls in Node's http
// module and several hundred kilobytes for what is six requests here. The base
// URL and the `fetch` are the caller's, so the node tests drive it with a stub
// and the worker tests reach the Stripe test double
// (test/billing/fake-stripe.ts) on the outbound service. Every reply is read
// through a schema: only the fields billing uses, and a reply without them is a
// failure, never a half-read object.

/** A value Stripe's form encoding can carry: nested objects and lists become `a[b][0]=…`. */
export type FormValue = string | number | boolean | FormParams | readonly FormValue[];
export interface FormParams {
  readonly [key: string]: FormValue | undefined;
}

/**
 * What Checkout is asked for. `consent_collection` has it ask for agreement to
 * the terms of service with a box to tick before paying, and `custom_text` says
 * what that box stands for: Markdown links, at most 1,200 characters.
 */
export interface CheckoutParams extends FormParams {
  readonly consent_collection?: { readonly terms_of_service: 'required' };
  readonly custom_text?: {
    readonly terms_of_service_acceptance: { readonly message: string };
  };
}

/**
 * What the Billing Portal is asked for: its front page, or with `flow_data`
 * the one page that cancels a subscription, then back to `return_url`.
 */
export interface PortalParams extends FormParams {
  readonly customer: string;
  readonly return_url?: string;
  readonly flow_data?: {
    readonly type: 'subscription_cancel';
    readonly subscription_cancel: { readonly subscription: string };
    readonly after_completion: {
      readonly type: 'redirect';
      readonly redirect: { readonly return_url: string };
    };
  };
}

function isList(value: FormValue): value is readonly FormValue[] {
  return Array.isArray(value);
}

/**
 * Stripe's `application/x-www-form-urlencoded` body: nested keys in brackets
 * (`line_items[0][price]=price_…`), lists by index, absent values left out.
 */
export function formEncode(params: FormParams): string {
  const pairs: [string, string][] = [];
  const walk = (key: string, value: FormValue | undefined): void => {
    if (value === undefined) {
      return;
    }
    if (typeof value !== 'object') {
      pairs.push([key, String(value)]);
      return;
    }
    const entries: [string, FormValue | undefined][] = isList(value)
      ? value.map((entry, index) => [String(index), entry])
      : Object.entries(value);
    for (const [name, entry] of entries) {
      walk(key === '' ? name : `${key}[${name}]`, entry);
    }
  };
  walk('', params);
  return new URLSearchParams(pairs).toString();
}

const subscriptionItemSchema = z.object({
  id: z.string(),
  quantity: z.optional(z.nullable(z.int())),
  price: z.object({ id: z.string() }),
  current_period_start: z.int(),
  current_period_end: z.int(),
});

/** A subscription as billing reads it (the pinned version keeps the period on its items). */
export const stripeSubscriptionSchema = z.object({
  id: z.string(),
  customer: z.string(),
  status: subscriptionStatusSchema,
  /** When it began: its anniversaries are a monthly plan's yearly marks. */
  start_date: z.int(),
  cancel_at_period_end: z.boolean(),
  cancel_at: z.optional(z.nullable(z.int())),
  ended_at: z.optional(z.nullable(z.int())),
  trial_end: z.optional(z.nullable(z.int())),
  metadata: z._default(z.record(z.string(), z.string()), {}),
  items: z.object({ data: z.array(subscriptionItemSchema) }),
});
export type StripeSubscription = z.infer<typeof stripeSubscriptionSchema>;

/**
 * A Price as billing reads it, to show what a seat costs before Checkout:
 * its amount in the currency's smallest unit (null for one that is not a
 * flat amount, a tiered Price) and how often it recurs.
 */
const priceSchema = z.object({
  id: z.string(),
  currency: z.string(),
  unit_amount: z.nullable(z.int()),
  recurring: z.nullable(z.object({ interval: z.string(), interval_count: z.int() })),
});
export type StripePrice = z.infer<typeof priceSchema>;

const sessionSchema = z.object({ id: z.string(), url: z.string() });
/** What an invoice would come to: its total (below zero is credit kept for later ones) and what is due of it. */
const previewSchema = z.object({ amount_due: z.int(), total: z.int(), currency: z.string() });
export type InvoicePreview = z.infer<typeof previewSchema>;
const errorSchema = z.object({
  error: z.object({ message: z.optional(z.string()), code: z.optional(z.string()) }),
});

/** Stripe answered with an error, or with something billing cannot read. */
export class StripeFailure extends Error {
  override readonly name = 'StripeFailure';
  constructor(
    readonly status: number,
    message: string,
    readonly stripeCode: string | null = null,
  ) {
    super(message);
  }
}

export interface StripeClient {
  /** POST /v1/checkout/sessions: where to send the browser to subscribe. */
  readonly createCheckoutSession: (params: CheckoutParams) => Promise<{ id: string; url: string }>;
  /** POST /v1/billing_portal/sessions: where to send the browser to manage the subscription. */
  readonly createPortalSession: (params: PortalParams) => Promise<{ id: string; url: string }>;
  /** GET /v1/subscriptions/:id. */
  readonly getSubscription: (id: string) => Promise<StripeSubscription>;
  /** GET /v1/prices/:id: what a tier costs a seat, shown before Checkout. */
  readonly getPrice: (id: string) => Promise<StripePrice>;
  /** POST /v1/invoices/create_preview: what a change would cost, before it is made. */
  readonly previewInvoice: (params: FormParams) => Promise<InvoicePreview>;
  /** POST /v1/subscriptions/:id, once per `idempotencyKey`. */
  readonly updateSubscription: (
    id: string,
    params: FormParams,
    idempotencyKey: string,
  ) => Promise<StripeSubscription>;
}

/** Where one subscription is read and changed. */
function subscriptionPath(id: string): string {
  return `/v1/subscriptions/${encodeURIComponent(id)}`;
}

export interface StripeClientOptions {
  readonly secretKey: string;
  readonly fetcher?: Fetcher;
  readonly baseUrl?: string;
}

export function stripeClient({
  secretKey,
  fetcher = async (input, init) => await fetch(input, init),
  baseUrl = STRIPE_API_BASE,
}: StripeClientOptions): StripeClient {
  const request = async <T>(
    method: 'GET' | 'POST',
    path: string,
    schema: z.ZodMiniType<T>,
    params?: FormParams,
    idempotencyKey?: string,
  ): Promise<T> => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      'Stripe-Version': STRIPE_API_VERSION,
      Accept: 'application/json',
    };
    if (params !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    if (idempotencyKey !== undefined) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    const response = await fetcher(`${baseUrl}${path}`, {
      method,
      headers,
      ...(params === undefined ? {} : { body: formEncode(params) }),
      signal: AbortSignal.timeout(STRIPE_FETCH_TIMEOUT_MS),
    });
    const reply: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = z.safeParse(errorSchema, reply);
      throw new StripeFailure(
        response.status,
        (failure.success ? failure.data.error.message : undefined) ??
          `Stripe answered ${String(response.status)}`,
        (failure.success ? failure.data.error.code : undefined) ?? null,
      );
    }
    const parsed = z.safeParse(schema, reply);
    if (!parsed.success) {
      throw new StripeFailure(response.status, `Stripe's reply to ${path} could not be read`);
    }
    return parsed.data;
  };
  return {
    createCheckoutSession: async (params) =>
      await request('POST', '/v1/checkout/sessions', sessionSchema, params),
    createPortalSession: async (params) =>
      await request('POST', '/v1/billing_portal/sessions', sessionSchema, params),
    getSubscription: async (id) =>
      await request('GET', subscriptionPath(id), stripeSubscriptionSchema),
    getPrice: async (id) =>
      await request('GET', `/v1/prices/${encodeURIComponent(id)}`, priceSchema),
    previewInvoice: async (params) =>
      await request('POST', '/v1/invoices/create_preview', previewSchema, params),
    updateSubscription: async (id, params, idempotencyKey) =>
      await request('POST', subscriptionPath(id), stripeSubscriptionSchema, params, idempotencyKey),
  };
}
