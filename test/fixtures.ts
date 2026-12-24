// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Shared by vitest.config.ts (which injects these as the worker project's
// bindings) and the workerd integration tests.
export const TEST_USERNAME = 'tester';
export const TEST_PASSWORD = 'correct horse battery staple';
export const TEST_ORIGIN = 'http://localhost';
/** The token the `worker-maps` project lends the Worker; the fake Mapbox expects it. */
export const TEST_MAPBOX_TOKEN = 'pk.test-token';
/**
 * The Google and Microsoft registrations the identity tests lend the Worker
 * (test/identity.ts); the OIDC test double (test/oidc/fake-provider.ts)
 * refuses a token request made with any other.
 */
export const TEST_OIDC_CLIENTS = {
  google: { clientId: 'test-google-client.apps.example', clientSecret: 'test-google-secret' },
  microsoft: {
    clientId: '00000000-0000-4000-8000-0000000000aa',
    clientSecret: 'test-microsoft-secret',
  },
} as const;

/**
 * The Stripe account the billing tests lend the Worker (test/billing/worker.ts):
 * the test double (test/billing/fake-stripe.ts) refuses any other key, and
 * the fixtures are signed with this webhook secret. Each Price's amount per
 * seat is the double's, for its upcoming-invoice previews.
 */
export const TEST_STRIPE = {
  secretKey: 'sk_test_double',
  webhookSecret: 'whsec_double',
  prices: {
    starter: { month: 'price_startermonth' },
    pro: { month: 'price_promonth', year: 'price_proyear' },
    business: { month: 'price_businessmonth' },
    /** The field seat's: a second item at the subscription's interval. */
    field: { month: 'price_fieldmonth', year: 'price_fieldyear' },
  },
  /** Cents a seat costs a period, per Price. */
  amounts: {
    price_startermonth: 900,
    price_promonth: 2500,
    price_proyear: 25_000,
    price_businessmonth: 6000,
    price_fieldmonth: 600,
    price_fieldyear: 6000,
  },
} as const;

/**
 * What a test asks the double's token endpoint to sign: the ID token's
 * claims, which key signs it (`published`, the one the keys endpoint serves,
 * or `rogue`, one it never does), and the PKCE challenge the start sent.
 */
export interface CodeInstruction {
  readonly claims: Readonly<Record<string, unknown>>;
  readonly signer: 'published' | 'rogue';
  readonly challenge: string;
}
/** The sender the `worker-mail` project sets up, so mail counts as configured there. */
export const TEST_MAIL_FROM = 'Test Docs <no-reply@example.com>';
