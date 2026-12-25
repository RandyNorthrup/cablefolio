// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { SECRET_KEY_BYTES } from '../shared/constants.ts';
import { hashPassword } from './auth/password.ts';
import { base64UrlEncode } from './crypto/base64url.ts';
import { ConfigError, loadConfig } from './env.ts';

function key(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
}

async function validEnv(): Promise<Record<string, string>> {
  return {
    APP_NAME: 'Northwind Docs',
    AUTH_USERNAME: 'randy',
    AUTH_PASSWORD_HASH: await hashPassword('pw'),
    SESSION_SECRET: key(),
  };
}

/** Each tier's limits, as wrangler.jsonc's PLAN_TIERS var holds them: a ladder. */
const PAID = {
  fieldSeats: 0,
  fieldTrialSeats: 0,
  storage: { gb: 5, perSeat: true },
  recycleBinDays: 30,
  maxProperties: null,
  maxShareLinks: null,
  madeWithFooter: false,
  support: { response: 'one_business_day', namedContact: false },
};
const TIERS = {
  free: {
    ...PAID,
    seats: 1,
    trialSeats: 1,
    features: [],
    storage: { gb: 2, perSeat: false },
    maxProperties: 3,
    maxShareLinks: 1,
    madeWithFooter: true,
    support: { response: 'community', namedContact: false },
  },
  // The paid plans take any number of staff seats (null), the Free plan one.
  starter: { ...PAID, seats: null, trialSeats: 5, features: [] },
  pro: { ...PAID, seats: null, trialSeats: 5, features: ['webhooks'] },
  business: { ...PAID, seats: null, trialSeats: 5, features: ['webhooks', 'provider_mfa_trust'] },
};
/** The published policies, which the tiers need beside them. */
const POLICY = {
  priceLockMonths: 24,
  priceRiseMaxPercent: 5,
  priceRiseNoticeDays: 90,
  foundingOrganizations: 100,
  moneyBackDays: 60,
  trialExtensionDays: 30,
  migrationHelp: { minSeats: 5, hoursCap: 4 },
  supportEmail: null,
};
const PLANS = { PLAN_TIERS: TIERS, PLAN_POLICY: POLICY };
/** What the service is offered under, as wrangler.hosted.jsonc's TERMS var holds it. */
const TERMS = {
  version: '2026-12-25',
  termsUrl: 'https://service.example/terms/',
  dpaUrl: 'https://service.example/dpa/',
  privacyUrl: 'https://service.example/privacy/',
};

/** The Stripe settings billing needs, all three. */
const PRICES = { pro: { month: 'price_promonth', year: 'price_proyear' } };
const STRIPE = {
  STRIPE_SECRET_KEY: 'sk_test_example',
  STRIPE_WEBHOOK_SECRET: 'whsec_example',
  STRIPE_PRICES: JSON.stringify(PRICES),
  ...PLANS,
};

function failureMessage(env: unknown): string {
  try {
    loadConfig(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig', () => {
  it('parses a complete environment', async () => {
    const env = await validEnv();
    const config = loadConfig(env);
    expect(config.username).toBe('randy');
    expect(config.appName).toBe('Northwind Docs');
    expect(config.sessionSecret).toHaveLength(SECRET_KEY_BYTES);
    expect(config.passwordHash.iterations).toBeGreaterThan(0);
  });

  it('memoizes per env object', async () => {
    const env = await validEnv();
    expect(loadConfig(env)).toBe(loadConfig(env));
    expect(loadConfig({ ...env })).not.toBe(loadConfig(env));
  });

  it('names a missing key without leaking any value', async () => {
    const env = await validEnv();
    const { SESSION_SECRET: _omitted, ...withoutSecret } = env;
    expect(() => loadConfig(withoutSecret)).toThrow(ConfigError);
    const message = failureMessage(withoutSecret);
    expect(message).toContain('SESSION_SECRET');
    expect(message).not.toContain(env['AUTH_PASSWORD_HASH']);
  });

  it('rejects a key of the wrong length or alphabet', async () => {
    const env = await validEnv();
    expect(() => loadConfig({ ...env, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET.*32/u);
    expect(() => loadConfig({ ...env, SESSION_SECRET: `${key()}+` })).toThrow(/SESSION_SECRET/u);
  });

  it('turns mail on only with a sender address and the EMAIL binding, and address lookup with its token', async () => {
    const env = await validEnv();
    const EMAIL = { send: async () => await Promise.resolve({ messageId: 'm' }) };
    expect(loadConfig(env).mail).toBeNull();
    expect(loadConfig(env).mapboxToken).toBeNull();
    expect(loadConfig({ ...env, EMAIL, MAIL_FROM: '' }).mail).toBeNull();
    expect(loadConfig({ ...env, MAIL_FROM: 'a@b.c' }).mail).toBeNull();
    expect(loadConfig({ ...env, EMAIL: {}, MAIL_FROM: 'a@b.c' }).mail).toBeNull();
    expect(loadConfig({ ...env, EMAIL, MAIL_FROM: 'a@b.c' }).mail).toEqual({
      sender: EMAIL,
      from: 'a@b.c',
    });
    expect(loadConfig({ ...env, MAPBOX_TOKEN: '' }).mapboxToken).toBeNull();
    expect(loadConfig({ ...env, MAPBOX_TOKEN: 'pk.x' }).mapboxToken).toBe('pk.x');
  });

  it('turns device credentials on only with a well-formed CREDENTIAL_KEY', async () => {
    const env = await validEnv();
    expect(loadConfig(env).credentialKeys).toBeNull();
    expect(loadConfig({ ...env, CREDENTIAL_KEY: '' }).credentialKeys).toBeNull();
    const current = key();
    const on = loadConfig({ ...env, CREDENTIAL_KEY: current });
    expect(on.credentialKeys?.current).toHaveLength(SECRET_KEY_BYTES);
    expect(on.credentialKeys?.previous).toBeNull();
    const rotating = loadConfig({
      ...env,
      CREDENTIAL_KEY: current,
      CREDENTIAL_KEY_PREVIOUS: key(),
    });
    expect(rotating.credentialKeys?.previous).toHaveLength(SECRET_KEY_BYTES);
    expect(() => loadConfig({ ...env, CREDENTIAL_KEY: 'short' })).toThrow(/CREDENTIAL_KEY/u);
    expect(() =>
      loadConfig({ ...env, CREDENTIAL_KEY: current, CREDENTIAL_KEY_PREVIOUS: 'x' }),
    ).toThrow(/CREDENTIAL_KEY_PREVIOUS/u);
  });

  it('rejects a malformed password hash with the parser reason', async () => {
    const env = await validEnv();
    expect(() => loadConfig({ ...env, AUTH_PASSWORD_HASH: 'plain-text' })).toThrow(
      /AUTH_PASSWORD_HASH: .*four/u,
    );
  });

  it('turns sign-up on only when it says on, with or without the tiers configured', async () => {
    const env = await validEnv();
    expect(loadConfig(env).signup).toBe(false);
    expect(loadConfig({ ...env, SELF_SIGNUP: 'off' }).signup).toBe(false);
    // Without tiers there is no billing either, and a sign-up starts with no plan.
    expect(loadConfig({ ...env, SELF_SIGNUP: 'on' })).toMatchObject({
      signup: true,
      tiers: null,
      billing: null,
    });
    expect(loadConfig({ ...env, SELF_SIGNUP: 'on', ...PLANS }).signup).toBe(true);
    expect(() => loadConfig({ ...env, SELF_SIGNUP: 'yes' })).toThrow(/SELF_SIGNUP/u);
  });

  it('reads the tiers as wrangler.jsonc gives them or as JSON text, and refuses a malformed set', async () => {
    const env = await validEnv();
    expect(loadConfig(env).tiers).toBeNull();
    expect(loadConfig({ ...env, ...PLANS }).tiers).toEqual(TIERS);
    expect(loadConfig({ ...env, ...PLANS, PLAN_TIERS: JSON.stringify(TIERS) }).tiers).toEqual(
      TIERS,
    );
    expect(() => loadConfig({ ...env, ...PLANS, PLAN_TIERS: '{not json' })).toThrow(
      /PLAN_TIERS: must be JSON/u,
    );
    expect(() =>
      loadConfig({ ...env, ...PLANS, PLAN_TIERS: JSON.stringify({ ...TIERS, pro: { seats: 0 } }) }),
    ).toThrow(/PLAN_TIERS: pro/u);
    // The Free plan's staff seats are a number: an ended trial falls to it only when it fits them.
    expect(() =>
      loadConfig({
        ...env,
        ...PLANS,
        PLAN_TIERS: JSON.stringify({ ...TIERS, free: { ...TIERS.free, seats: null } }),
      }),
    ).toThrow(/PLAN_TIERS: free/u);
  });

  it('reads the policies beside the tiers, and refuses either one without the other', async () => {
    const env = await validEnv();
    expect(loadConfig(env).policy).toBeNull();
    expect(loadConfig({ ...env, ...PLANS }).policy).toEqual(POLICY);
    expect(loadConfig({ ...env, ...PLANS, PLAN_POLICY: JSON.stringify(POLICY) }).policy).toEqual(
      POLICY,
    );
    expect(failureMessage({ ...env, PLAN_TIERS: TIERS })).toMatch(
      /PLAN_POLICY: must be set beside PLAN_TIERS/u,
    );
    expect(failureMessage({ ...env, PLAN_POLICY: POLICY })).toMatch(
      /PLAN_TIERS: must be set beside PLAN_POLICY/u,
    );
    expect(
      failureMessage({ ...env, ...PLANS, PLAN_POLICY: { ...POLICY, supportEmail: 'nobody' } }),
    ).toMatch(/PLAN_POLICY/u);
  });

  it('takes the terms the service is offered under, as an object or as text, and has none unset', async () => {
    const env = await validEnv();
    expect(loadConfig(env).terms).toBeNull();
    expect(loadConfig({ ...env, TERMS: '' }).terms).toBeNull();
    expect(loadConfig({ ...env, TERMS }).terms).toEqual(TERMS);
    expect(loadConfig({ ...env, TERMS: JSON.stringify(TERMS) }).terms).toEqual(TERMS);
  });

  it('refuses terms that are undated, incomplete, or not on https', async () => {
    const env = await validEnv();
    const { dpaUrl: _dpaUrl, ...incomplete } = TERMS;
    for (const wrong of [
      { ...TERMS, version: 'December 2026' },
      { ...TERMS, version: '2026-02-30' },
      { ...TERMS, termsUrl: TERMS.termsUrl.replace('https:', 'http:') },
      { ...TERMS, privacyUrl: '/privacy/' },
      incomplete,
      'https://service.example/terms/',
    ]) {
      expect(failureMessage({ ...env, TERMS: wrong })).toMatch(/TERMS/u);
    }
  });

  it('refuses a matrix whose tiers do not climb, naming where', async () => {
    const env = await validEnv();
    const shrunk = { ...TIERS, business: { ...TIERS.business, features: ['provider_mfa_trust'] } };
    expect(failureMessage({ ...env, ...PLANS, PLAN_TIERS: shrunk })).toMatch(
      /PLAN_TIERS: Business gives less than Pro: it lacks webhooks/u,
    );
    expect(loadConfig({ ...env, ...PLANS }).tiers).not.toBeNull();
  });

  it('sets a provider up only with both halves of its pair, and names a missing half', async () => {
    const env = await validEnv();
    expect(loadConfig(env).oidc).toEqual({});
    expect(
      loadConfig({ ...env, OIDC_GOOGLE_CLIENT_ID: 'id', OIDC_GOOGLE_CLIENT_SECRET: 'secret' }).oidc,
    ).toEqual({ google: { clientId: 'id', clientSecret: 'secret' } });
    expect(() => loadConfig({ ...env, OIDC_MICROSOFT_CLIENT_ID: 'id' })).toThrow(
      /OIDC_MICROSOFT_CLIENT_SECRET/u,
    );
    expect(failureMessage({ ...env, OIDC_GOOGLE_CLIENT_SECRET: 'hunter2' })).not.toContain(
      'hunter2',
    );
  });

  it('leaves billing off without the Stripe settings, and on with all three', async () => {
    const env = await validEnv();
    expect(loadConfig(env).billing).toBeNull();
    expect(loadConfig({ ...env, ...STRIPE }).billing).toEqual({
      secretKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      prices: PRICES,
      automaticTax: false,
    });
    expect(
      loadConfig({ ...env, ...STRIPE, STRIPE_PRICES: PRICES, STRIPE_AUTOMATIC_TAX: 'on' }).billing,
    ).toMatchObject({ prices: PRICES, automaticTax: true });
  });

  it('names whichever Stripe setting is missing, and never a value', async () => {
    const env = await validEnv();
    expect(failureMessage({ ...env, STRIPE_SECRET_KEY: 'sk_test_hidden' })).toMatch(
      /STRIPE_WEBHOOK_SECRET, STRIPE_PRICES: must be set/u,
    );
    expect(failureMessage({ ...env, STRIPE_SECRET_KEY: 'sk_test_hidden' })).not.toContain(
      'sk_test_hidden',
    );
    expect(failureMessage({ ...env, ...STRIPE, STRIPE_SECRET_KEY: '' })).toMatch(
      /STRIPE_SECRET_KEY: must be set/u,
    );
    expect(failureMessage({ ...env, STRIPE_PRICES: JSON.stringify(PRICES) })).toMatch(
      /STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: must be set/u,
    );
  });

  it('refuses a key of the wrong kind, a Price that is not one, one Price sold twice, and billing without tiers', async () => {
    const env = await validEnv();
    expect(failureMessage({ ...env, ...STRIPE, STRIPE_SECRET_KEY: 'pk_test_public' })).toMatch(
      /STRIPE_SECRET_KEY: must be a secret/u,
    );
    expect(
      loadConfig({ ...env, ...STRIPE, STRIPE_SECRET_KEY: 'rk_test_x' }).billing,
    ).not.toBeNull();
    expect(failureMessage({ ...env, ...STRIPE, STRIPE_WEBHOOK_SECRET: 'secret' })).toMatch(
      /STRIPE_WEBHOOK_SECRET: must be the endpoint/u,
    );
    expect(
      failureMessage({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({ pro: { month: 'prod_1' } }),
      }),
    ).toMatch(/STRIPE_PRICES: pro.month: must be a Stripe Price id/u);
    expect(
      failureMessage({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({
          pro: { month: 'price_a' },
          business: { month: 'price_a' },
        }),
      }),
    ).toMatch(/one tier \(or the field seat\) and interval only/u);
    expect(
      failureMessage({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({ pro: { month: 'price_a' }, field: { month: 'price_a' } }),
      }),
    ).toMatch(/one tier \(or the field seat\) and interval only/u);
    expect(
      loadConfig({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({ ...PRICES, field: { month: 'price_fieldmonth' } }),
      }).billing?.prices.field,
    ).toEqual({ month: 'price_fieldmonth' });
    expect(failureMessage({ ...env, ...STRIPE, STRIPE_PRICES: '{' })).toMatch(
      /STRIPE_PRICES: must be JSON/u,
    );
    expect(failureMessage({ ...env, ...STRIPE, PLAN_TIERS: '', PLAN_POLICY: '' })).toMatch(
      /PLAN_TIERS: must be set when billing is/u,
    );
  });

  it('knows the Prices a plan was sold at before, each for one plan and interval only', async () => {
    const env = await validEnv();
    const past = { month: ['price_older'] };
    expect(
      loadConfig({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({ pro: { month: 'price_a', past } }),
      }).billing?.prices.pro,
    ).toEqual({ month: 'price_a', past });
    // A Price once sold for one thing cannot stand for another.
    expect(
      failureMessage({
        ...env,
        ...STRIPE,
        STRIPE_PRICES: JSON.stringify({
          pro: { month: 'price_a', past },
          starter: { year: 'price_older' },
        }),
      }),
    ).toMatch(/one tier \(or the field seat\) and interval only/u);
  });

  it('rejects a non-object environment', () => {
    expect(() => loadConfig(null)).toThrow(ConfigError);
    expect(() => loadConfig('nope')).toThrow(ConfigError);
  });
});
