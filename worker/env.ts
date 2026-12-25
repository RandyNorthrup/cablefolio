// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { BILLING_INTERVALS, OIDC_PROVIDERS, SECRET_KEY_BYTES } from '../shared/constants.ts';
import { planMatrixProblems } from '../shared/plan-matrix.ts';
import {
  PAID_PLAN_TIERS,
  type PlanPolicy,
  planPolicySchema,
  type TierConfig,
  tierConfigSchema,
} from '../shared/schemas/organization.ts';
import { type TermsConfig, termsConfigSchema } from '../shared/schemas/terms.ts';
import { type ParsedPasswordHash, parsePasswordHash } from './auth/password.ts';
import { base64UrlDecode } from './crypto/base64url.ts';
import type { OidcProvider } from '../shared/schemas/identity.ts';
import type { MailConfig } from './email/send.ts';

// Startup validation of everything the Worker needs from its environment.
// A missing or malformed secret fails the first request with a 500 and a
// precise log line naming the key (never its value), instead of failing at
// the first login or, worse, silently accepting anything.

const keySchema = z.string().check(
  z.refine(
    (value) => {
      try {
        return base64UrlDecode(value).length === SECRET_KEY_BYTES;
      } catch {
        return false;
      }
    },
    { error: `must be ${String(SECRET_KEY_BYTES)} random bytes encoded as base64url` },
  ),
);

const nonEmpty = z.string().check(z.minLength(1, 'must not be empty'));

/** A Stripe Price id, as the dashboard shows it. */
const priceIdSchema = z
  .string()
  .check(z.regex(/^price_[A-Za-z0-9]+$/u, 'must be a Stripe Price id'));
const pastPricesSchema = z.optional(z.array(priceIdSchema));
/**
 * One tier's Prices: monthly, yearly, or both, and under `past` those it was
 * sold at before. A subscriber keeps the Price they subscribed at (the price
 * lock), so a Price replaced here moves to `past`: still known for what it is,
 * never sold again.
 */
const tierPricesSchema = z.object({
  month: z.optional(priceIdSchema),
  year: z.optional(priceIdSchema),
  past: z.optional(z.object({ month: pastPricesSchema, year: pastPricesSchema })),
});
/**
 * The Price of each paid tier and interval sold; a tier with none is not sold.
 * `field` is the capture-only field seat's, a second item on a Pro or Business
 * subscription billed at the interval the subscription is; without it, field
 * seats are not sold here.
 */
const stripePricesSchema = z.object({
  starter: z.optional(tierPricesSchema),
  pro: z.optional(tierPricesSchema),
  business: z.optional(tierPricesSchema),
  field: z.optional(tierPricesSchema),
});
export type StripePrices = z.infer<typeof stripePricesSchema>;
/** What a secret API key starts with: a full secret key or a restricted one. */
const SECRET_KEY_PREFIXES = ['sk_', 'rk_'] as const;
const WEBHOOK_SECRET_PREFIX = 'whsec_';

const envSchema = z.object({
  APP_NAME: nonEmpty,
  AUTH_USERNAME: nonEmpty,
  AUTH_PASSWORD_HASH: nonEmpty,
  SESSION_SECRET: keySchema,
  // Optional: password reset by email (see worker/email/send.ts). The
  // sender is the EMAIL binding, read beside the parsed values below.
  MAIL_FROM: z.optional(z.string()),
  // Optional: address autocomplete via Mapbox (see worker/geocode/mapbox.ts).
  // Absent or empty turns the feature off; the property form stays a plain input.
  MAPBOX_TOKEN: z.optional(z.string()),
  // Optional: device credentials sealed at rest (worker/crypto/aead.ts).
  // Absent or empty turns the feature off; a malformed key fails loudly.
  // CREDENTIAL_KEY_PREVIOUS is set only while rotating (wiki, Runbooks): values
  // sealed under it still open until POST /api/credentials/rotate re-seals
  // them under the current key.
  CREDENTIAL_KEY: z.optional(z.union([z.literal(''), keySchema])),
  CREDENTIAL_KEY_PREVIOUS: z.optional(z.union([z.literal(''), keySchema])),
  // Optional: self sign-up. Off unless it says on, so a self-hosted install
  // keeps today's behavior: accounts are made by a manager or by invitation
  // only.
  SELF_SIGNUP: z.optional(z.enum(['on', 'off', ''])),
  // The plan matrix: each tier's seats (a paid plan's staff seats null, for any
  // number), features, and limits, a wrangler.jsonc var (an object) or the same
  // JSON as text. Needed once any organization is on a tier: sign-up starts
  // every organization on the trial tier.
  PLAN_TIERS: z.optional(z.union([tierConfigSchema, z.string()])),
  // The published billing policies: the price lock, the money-back days, the
  // trial's one extension, the free migration help, and the support address.
  // Needed with PLAN_TIERS: Billing states them.
  PLAN_POLICY: z.optional(z.union([planPolicySchema, z.string()])),
  // Optional: the terms the service is offered under, and the day the version in
  // force is dated (an object in wrangler.jsonc, or the same JSON as text). Each
  // organization with a plan is asked to agree to them before it changes
  // anything (worker/http/plan.ts). Absent, nobody is asked to agree to anything.
  TERMS: z.optional(z.union([termsConfigSchema, z.string()])),
  // Optional: Google and Microsoft sign-in, each provider on only with both
  // halves of its pair.
  OIDC_GOOGLE_CLIENT_ID: z.optional(z.string()),
  OIDC_GOOGLE_CLIENT_SECRET: z.optional(z.string()),
  OIDC_MICROSOFT_CLIENT_ID: z.optional(z.string()),
  OIDC_MICROSOFT_CLIENT_SECRET: z.optional(z.string()),
  // Optional: billing through Stripe. On only with all three: the secret API
  // key, the webhook endpoint's signing secret, and the Price of each tier and
  // interval sold (an object in wrangler.jsonc, or the same JSON as text).
  // Without them the installation bills nobody, as `main`.
  STRIPE_SECRET_KEY: z.optional(z.string()),
  STRIPE_WEBHOOK_SECRET: z.optional(z.string()),
  STRIPE_PRICES: z.optional(z.union([stripePricesSchema, z.string()])),
  // Optional: Stripe Tax calculates and collects tax at Checkout ("on").
  STRIPE_AUTOMATIC_TAX: z.optional(z.enum(['on', 'off', ''])),
});

/** One provider's registration: the client id and its secret. */
export interface OidcClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Billing through Stripe: the keys, the Prices sold, and whether Stripe Tax applies. */
export interface BillingConfig {
  readonly secretKey: string;
  readonly webhookSecret: string;
  readonly prices: StripePrices;
  readonly automaticTax: boolean;
}

export interface CredentialKeys {
  readonly current: Uint8Array;
  readonly previous: Uint8Array | null;
}

export interface AppConfig {
  readonly appName: string;
  readonly username: string;
  readonly passwordHash: ParsedPasswordHash;
  /** The same hash as stored, to seed the owner account (migration 0005). */
  readonly passwordHashText: string;
  readonly sessionSecret: Uint8Array;
  /** Null until MAIL_FROM is set and the EMAIL binding is there; the reset-by-email flow needs it. */
  readonly mail: MailConfig | null;
  /** Null until MAPBOX_TOKEN is set; address autocomplete needs it. */
  readonly mapboxToken: string | null;
  /** Null until CREDENTIAL_KEY is set; device credentials need it. */
  readonly credentialKeys: CredentialKeys | null;
  /** Whether anyone may sign up (SELF_SIGNUP=on). */
  readonly signup: boolean;
  /** The tiers' limits; null until PLAN_TIERS is set, which sign-up needs. */
  readonly tiers: TierConfig | null;
  /** The published billing policies; set exactly when the tiers are. */
  readonly policy: PlanPolicy | null;
  /** The terms organizations agree to; null until TERMS is set: nobody is asked to agree. */
  readonly terms: TermsConfig | null;
  /** The providers set up for sign-in, each with its registration; absent ones have no button. */
  readonly oidc: Readonly<Partial<Record<OidcProvider, OidcClient>>>;
  /** Null until the Stripe keys and Prices are set: the installation then bills nobody. */
  readonly billing: BillingConfig | null;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

const cache = new WeakMap<object, AppConfig>();

/** The EMAIL binding (wrangler.jsonc `send_email`), when the Worker has one. */
function mailSender(env: unknown): SendEmail | null {
  if (typeof env !== 'object' || env === null || !('EMAIL' in env)) {
    return null;
  }
  const binding: unknown = env.EMAIL;
  return typeof binding === 'object' &&
    binding !== null &&
    'send' in binding &&
    typeof binding.send === 'function'
    ? (binding as SendEmail)
    : null;
}

/**
 * Validate and parse the environment. Results are memoized per env object,
 * which in workerd means once per isolate.
 */
export function loadConfig(env: unknown): AppConfig {
  if (typeof env === 'object' && env !== null) {
    const cached = cache.get(env);
    if (cached !== undefined) {
      return cached;
    }
  }
  const config = parseConfig(env);
  if (typeof env === 'object' && env !== null) {
    cache.set(env, config);
  }
  return config;
}

/**
 * A var holding JSON (PLAN_TIERS, STRIPE_PRICES, TERMS): the object
 * wrangler.jsonc gives, or the same JSON as text from .dev.vars or a secret.
 */
function parseJsonVar<T>(
  name: string,
  schema: z.ZodMiniType<T>,
  value: T | string | undefined,
): T | null {
  if (value === undefined || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return value;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new ConfigError(`Environment is misconfigured — ${name}: must be JSON`);
  }
  const result = z.safeParse(schema, parsed);
  if (!result.success) {
    throw new ConfigError(
      `Environment is misconfigured — ${name}: ${result.error.issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return result.data;
}

/** Text of a var, '' when it is absent. */
function textOf(value: string | undefined): string {
  return value ?? '';
}

/**
 * Billing, on only with the secret key, the webhook secret, and the Prices
 * all set; one or two of them alone is a mistake worth failing on rather
 * than a Billing section that half works. A key of the wrong kind (a
 * publishable `pk_` key pasted as the secret) and one Price sold as two
 * things are refused here, before any request reaches Stripe.
 */
function parseBilling(
  values: z.infer<typeof envSchema>,
  tiers: TierConfig | null,
): BillingConfig | null {
  const secretKey = textOf(values.STRIPE_SECRET_KEY);
  const webhookSecret = textOf(values.STRIPE_WEBHOOK_SECRET);
  const prices = parseJsonVar('STRIPE_PRICES', stripePricesSchema, values.STRIPE_PRICES);
  if (prices === null && secretKey === '' && webhookSecret === '') {
    return null;
  }
  const missing = [
    ...(secretKey === '' ? ['STRIPE_SECRET_KEY'] : []),
    ...(webhookSecret === '' ? ['STRIPE_WEBHOOK_SECRET'] : []),
    ...(prices === null ? ['STRIPE_PRICES'] : []),
  ];
  if (prices === null || missing.length > 0) {
    throw new ConfigError(
      `Environment is misconfigured — ${missing.join(', ')}: must be set beside the other Stripe settings`,
    );
  }
  if (!SECRET_KEY_PREFIXES.some((prefix) => secretKey.startsWith(prefix))) {
    throw new ConfigError(
      'Environment is misconfigured — STRIPE_SECRET_KEY: must be a secret (sk_) or restricted (rk_) key',
    );
  }
  if (!webhookSecret.startsWith(WEBHOOK_SECRET_PREFIX)) {
    throw new ConfigError(
      'Environment is misconfigured — STRIPE_WEBHOOK_SECRET: must be the endpoint’s signing secret (whsec_)',
    );
  }
  const ids = [...PAID_PLAN_TIERS, 'field' as const]
    .flatMap((tier) =>
      BILLING_INTERVALS.flatMap((interval) => [
        prices[tier]?.[interval],
        ...(prices[tier]?.past?.[interval] ?? []),
      ]),
    )
    .filter((id) => id !== undefined);
  if (new Set(ids).size !== ids.length) {
    throw new ConfigError(
      'Environment is misconfigured — STRIPE_PRICES: each Price may stand for one tier (or the field seat) and interval only',
    );
  }
  if (tiers === null) {
    throw new ConfigError(
      'Environment is misconfigured — PLAN_TIERS: must be set when billing is (a subscription is to a tier)',
    );
  }
  return {
    secretKey,
    webhookSecret,
    prices,
    automaticTax: values.STRIPE_AUTOMATIC_TAX === 'on',
  };
}

/**
 * The policies, set exactly when the tiers are; and the tiers, refused
 * unless they climb (shared/plan-matrix.ts): a Business that gives less than
 * Pro is a mistake worth failing on rather than a pricing page that lies.
 */
function parsePolicy(
  values: z.infer<typeof envSchema>,
  tiers: TierConfig | null,
): PlanPolicy | null {
  const policy = parseJsonVar('PLAN_POLICY', planPolicySchema, values.PLAN_POLICY);
  if ((policy === null) !== (tiers === null)) {
    throw new ConfigError(
      `Environment is misconfigured — ${policy === null ? 'PLAN_POLICY' : 'PLAN_TIERS'}: must be set beside ${policy === null ? 'PLAN_TIERS' : 'PLAN_POLICY'}`,
    );
  }
  const problems = tiers === null ? [] : planMatrixProblems(tiers);
  if (problems.length > 0) {
    throw new ConfigError(`Environment is misconfigured — PLAN_TIERS: ${problems.join('; ')}`);
  }
  return policy;
}

/**
 * The providers with both halves of their registration. One half alone is a
 * mistake worth failing on rather than a provider quietly missing its button.
 */
function parseOidc(
  values: Readonly<Partial<Record<string, unknown>>>,
): Partial<Record<OidcProvider, OidcClient>> {
  const clients: Partial<Record<OidcProvider, OidcClient>> = {};
  for (const provider of OIDC_PROVIDERS) {
    const prefix = `OIDC_${provider.toUpperCase()}_CLIENT_`;
    const id = values[`${prefix}ID`];
    const secret = values[`${prefix}SECRET`];
    const clientId = typeof id === 'string' ? id : '';
    const clientSecret = typeof secret === 'string' ? secret : '';
    if (clientId === '' && clientSecret === '') {
      continue;
    }
    if (clientId === '' || clientSecret === '') {
      throw new ConfigError(
        `Environment is misconfigured — ${prefix}${clientId === '' ? 'ID' : 'SECRET'}: must be set beside the other half of the pair`,
      );
    }
    clients[provider] = { clientId, clientSecret };
  }
  return clients;
}

function parseConfig(env: unknown): AppConfig {
  const result = z.safeParse(envSchema, env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Environment is misconfigured — ${problems}`);
  }
  const values = result.data;
  const sender = mailSender(env);
  let passwordHash: ParsedPasswordHash;
  try {
    passwordHash = parsePasswordHash(values.AUTH_PASSWORD_HASH);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unparseable';
    throw new ConfigError(`Environment is misconfigured — AUTH_PASSWORD_HASH: ${reason}`);
  }
  const tiers = parseJsonVar('PLAN_TIERS', tierConfigSchema, values.PLAN_TIERS);
  const policy = parsePolicy(values, tiers);
  return {
    // With billing, which needs the tiers, a sign-up starts a trial; without it
    // a new organization has no plan (worker/routes/signup.ts), so sign-up asks
    // for no tiers of its own.
    signup: values.SELF_SIGNUP === 'on',
    tiers,
    policy,
    terms: parseJsonVar('TERMS', termsConfigSchema, values.TERMS),
    oidc: parseOidc(values),
    billing: parseBilling(values, tiers),
    appName: values.APP_NAME,
    username: values.AUTH_USERNAME,
    passwordHash,
    passwordHashText: values.AUTH_PASSWORD_HASH,
    sessionSecret: base64UrlDecode(values.SESSION_SECRET),
    mail:
      sender === null || values.MAIL_FROM === undefined || values.MAIL_FROM === ''
        ? null
        : { sender, from: values.MAIL_FROM },
    mapboxToken:
      values.MAPBOX_TOKEN === undefined || values.MAPBOX_TOKEN === '' ? null : values.MAPBOX_TOKEN,
    credentialKeys:
      values.CREDENTIAL_KEY === undefined || values.CREDENTIAL_KEY === ''
        ? null
        : {
            current: base64UrlDecode(values.CREDENTIAL_KEY),
            previous:
              values.CREDENTIAL_KEY_PREVIOUS === undefined || values.CREDENTIAL_KEY_PREVIOUS === ''
                ? null
                : base64UrlDecode(values.CREDENTIAL_KEY_PREVIOUS),
          },
  };
}
