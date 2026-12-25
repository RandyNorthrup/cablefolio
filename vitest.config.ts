// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { COMMITTED_CONFIG, HOSTED_CONFIG } from './scripts/deploy-config.ts';
import { appName, readAppName, readPlanConfig, readPlanValues } from './scripts/vite-app-name.ts';
import { markdownDocuments } from './scripts/vite-markdown.ts';
import { SECRET_KEY_BYTES } from './shared/constants.ts';
import { fakeTurnstile } from './site/test/fake-turnstile.ts';
import { fakeOutbound } from './test/fake-outbound.ts';
import {
  TEST_MAIL_FROM,
  TEST_MAPBOX_TOKEN,
  TEST_PASSWORD,
  TEST_USERNAME,
} from './test/fixtures.ts';
import { hashPassword } from './worker/auth/password.ts';
import { base64UrlEncode } from './worker/crypto/base64url.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, 'migrations');
const SITE_MIGRATIONS_DIR = path.join(import.meta.dirname, 'site', 'migrations');

/**
 * The committed configuration's name, whatever wrangler.local.jsonc this
 * checkout has, and the paid service's plans: a self-hosted installation has
 * none, so the tests of what a plan allows need them given.
 */
const APP_NAME = readAppName(COMMITTED_CONFIG);
const PLANS = readPlanConfig();

/** Fresh random 256-bit key, base64url, for the test Worker's secrets. */
function testKey(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
}

// Coverage thresholds are load-bearing: lowering one is a decision to record in
// the pull request, not a quick fix. When a threshold flags a branch as
// unreachable, the branch is usually dead code — delete it rather than lower
// the number.
export const COVERAGE_THRESHOLDS = {
  lines: 90,
  functions: 90,
  branches: 85,
  statements: 90,
};

/**
 * What only ever runs inside workerd: the two Workers' entries, their routes,
 * and everything that reads D1, R2, or HTMLRewriter. workerd's node:inspector
 * stub cannot take V8 coverage ("The Session method is not implemented"), so
 * this run leaves these files out and vitest.workerd.config.ts counts them with
 * Istanbul, which measures by rewriting the code instead.
 */
export const WORKERD_FILES = [
  'worker/index.ts',
  'worker/routes/**/*.ts',
  'worker/http/**/*.ts',
  'worker/db/**/*.ts',
  'worker/report/data.ts',
  'worker/webhooks/dispatch.ts',
  'worker/backup/run.ts',
  'site/worker/{index,store,rate-limit,pages}.ts',
];

/**
 * The Worker under test: real workerd with a local D1 that has every
 * migration applied by test/apply-migrations.ts. Test-only secrets override
 * .dev.vars so the integration tests know the credentials without reading
 * the owner's login file. `mapboxToken` is empty for the main suite, so the
 * address routes report the feature off and nothing reaches Mapbox even
 * when a real token sits in .dev.vars; the `worker-maps` project lends a
 * token and answers as Mapbox itself (test/maps/fake-mapbox.ts). Every
 * outbound fetch from either Worker lands on the stand-ins in
 * test/fake-outbound.ts (Mapbox, a webhook receiver) or is refused.
 */
function workerProject(name: string, include: string[], mapboxToken: string, mailFrom = '') {
  return {
    plugins: [
      cloudflareTest(async () => ({
        wrangler: { configPath: `./${COMMITTED_CONFIG}` },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: await readD1Migrations(MIGRATIONS_DIR),
            AUTH_USERNAME: TEST_USERNAME,
            AUTH_PASSWORD_HASH: await hashPassword(TEST_PASSWORD),
            SESSION_SECRET: testKey(),
            MAPBOX_TOKEN: mapboxToken,
            // Mail is off under test whatever .dev.vars says: the reset flow
            // is asserted in both states by the tests themselves. The
            // `worker-mail` project turns it on, so the routes that refuse
            // without mail (the expiry digest's setting) are asserted with it.
            MAIL_FROM: mailFrom,
            // Sign-up and the providers are off under test whatever .dev.vars
            // says; the identity tests turn them on in an env of their own
            // (test/identity.ts), and the providers' endpoints are answered by
            // the OIDC test double (test/oidc/fake-provider.ts).
            SELF_SIGNUP: 'off',
            OIDC_GOOGLE_CLIENT_ID: '',
            OIDC_GOOGLE_CLIENT_SECRET: '',
            OIDC_MICROSOFT_CLIENT_ID: '',
            OIDC_MICROSOFT_CLIENT_SECRET: '',
            // The paid service's plans (wrangler.hosted.jsonc).
            PLAN_TIERS: JSON.stringify(PLANS.tiers),
            PLAN_POLICY: JSON.stringify(PLANS.policy),
            // No terms to agree to, whatever .dev.vars says; test/terms.test.ts
            // sets them in an env of its own.
            TERMS: '',
            // Billing is off under test whatever .dev.vars says; the billing
            // tests turn it on in an env of their own (test/billing/worker.ts),
            // and Stripe is answered by its test double
            // (test/billing/fake-stripe.ts).
            STRIPE_SECRET_KEY: '',
            STRIPE_WEBHOOK_SECRET: '',
            STRIPE_PRICES: '',
            STRIPE_AUTOMATIC_TAX: '',
            // Both credential keys are set so the rotation path (a value
            // sealed under the previous key still opens, then is re-sealed)
            // can be exercised; tests read them from `env`.
            CREDENTIAL_KEY: testKey(),
            CREDENTIAL_KEY_PREVIOUS: testKey(),
          },
          // Every outbound fetch from the Worker lands here instead of the
          // network: the stand-ins, and a refusal for anything else.
          outboundService: fakeOutbound,
          // No Browser Rendering under test. Miniflare 5.20261203 runs the
          // binding locally by launching Chrome, so the PDF routes rendered
          // for real and the tests of their 503 (no renderer) stopped
          // holding. The binding is moved to a name the Worker never reads,
          // so `env.BROWSER` is absent and no Chrome starts;
          // worker/report/pdf.test.ts covers the binding's contract.
          browserRendering: { binding: 'BROWSER_NOT_UNDER_TEST' },
        },
      })),
    ],
    test: {
      name,
      // Integration tests build sites through the real Worker; CI runners are slow.
      // A suite's beforeAll builds them too (the tenancy suites' two estates, with
      // their webhook deliveries), so a hook has the same ceiling as a test.
      testTimeout: 30_000,
      hookTimeout: 30_000,
      include,
      setupFiles: ['./test/apply-migrations.ts', './test/quiet-logs.ts'],
    },
  };
}

/**
 * The public website's Worker (site/) in real workerd with its own local D1
 * (site/migrations) and a small fixture of built pages in place of site/dist,
 * so its tests need no site build first. Turnstile's siteverify is answered by
 * site/test/fake-turnstile.ts; the widget's site key and the analytics token
 * start empty; mail settings are test values, and Email Service is miniflare's
 * local stand-in.
 */
function siteWorkerProject() {
  return {
    plugins: [
      cloudflareTest(async () => ({
        wrangler: { configPath: './site/wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: await readD1Migrations(SITE_MIGRATIONS_DIR),
            // The widget and the beacon are off under test whatever
            // site/wrangler.jsonc publishes; site/test/pages.test.ts turns
            // them on in an env of its own and asserts both states.
            TURNSTILE_SITE_KEY: '',
            CF_ANALYTICS_TOKEN: '',
            TURNSTILE_SECRET: 'test-turnstile-secret',
            MAIL_FROM: 'Cablefolio <no-reply@cablefolio.test>',
            NOTIFY_TO: 'owner@cablefolio.test',
          },
          assets: {
            directory: path.join(import.meta.dirname, 'site', 'test', 'fixtures', 'pages'),
            binding: 'ASSETS',
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
            assetConfig: { not_found_handling: '404-page', html_handling: 'auto-trailing-slash' },
          },
          outboundService: fakeTurnstile,
        },
      })),
    ],
    test: {
      name: 'site-worker',
      testTimeout: 30_000,
      include: ['site/test/**/*.test.ts'],
      setupFiles: ['./site/test/apply-migrations.ts', './test/quiet-logs.ts'],
    },
  };
}

// Six projects, each running tests where the code actually runs:
//   client — React components under jsdom with Testing Library.
//   node   — pure logic (shared schemas, worker crypto/auth/report builders)
//            under Node 24, which has the same WebCrypto surface as workerd.
//   worker — Hono routes inside real workerd (workerProject above).
//   worker-maps — the same Worker with a Mapbox token and a fake Mapbox.
//   worker-mail — the same Worker with mail set up (MAIL_FROM and the EMAIL binding).
//   site-worker — the public website's Worker (siteWorkerProject above).
export default defineConfig({
  test: {
    // Twenty jsdom workers on twenty cores thrash; half the cores finish the
    // suite sooner and keep any one file from starving (a per-project value
    // would need distinct group orders, so it is set for every project).
    maxWorkers: '50%',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}', 'shared/**/*.ts', 'worker/**/*.ts', 'site/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.{ts,tsx}',
        'src/main.tsx',
        'src/test-setup.ts',
        'src/test-utils/**',
        ...WORKERD_FILES,
        // Wrangler's own generated entry files, written under site/.wrangler
        // whenever the site is served locally; generated, not source.
        '**/.wrangler/**',
        'site/worker-configuration.d.ts',
        // The website's browser script runs only in a browser (site/e2e,
        // Playwright), and its build and check scripts are the gate itself,
        // run by npm run quality.
        'site/client/{main,forms,helpful,nav,search,theme}.ts',
        'site/scripts/**',
        'site/e2e/**',
        'site/test/**',
        'site/playwright.config.ts',
      ],
      thresholds: COVERAGE_THRESHOLDS,
    },
    projects: [
      {
        // The app's own documents are imported as parsed Markdown, and the app
        // knows the deployment's name, as in the build.
        plugins: [
          react(),
          appName(APP_NAME),
          markdownDocuments(APP_NAME, readPlanValues(APP_NAME, HOSTED_CONFIG)),
        ],
        test: {
          name: 'client',
          // The first render of a file loads the whole authenticated bundle; under
          // coverage on a busy machine that alone can pass the default 5 s, and
          // with a hundred files a starved worker has been seen to need over 10 s.
          // The timeout is a ceiling, not a delay: passing tests stay fast.
          testTimeout: 30_000,
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          // Stylesheets read as nothing here, but for one asked for as text: a
          // test may put the real rule on its page (hooks/use-opening.test.tsx).
          css: { include: [/\.css\?raw$/u] },
          setupFiles: ['./src/test-setup.ts'],
        },
      },
      {
        test: {
          name: 'node',
          // The website's tests build the whole site, which takes seconds; the same
          // ceiling as the other projects.
          testTimeout: 30_000,
          environment: 'node',
          include: [
            'shared/**/*.test.ts',
            'worker/**/*.test.ts',
            'scripts/**/*.test.ts',
            // The public website's build, content, and pure Worker modules
            // (site/test holds the workerd suite, site/e2e the Playwright one).
            'site/**/*.test.{ts,tsx}',
          ],
          exclude: ['site/test/**', 'site/e2e/**', '**/node_modules/**'],
        },
      },
      workerProject('worker', ['test/*.test.ts'], ''),
      workerProject('worker-maps', ['test/maps/*.test.ts'], TEST_MAPBOX_TOKEN),
      workerProject('worker-mail', ['test/mail/*.test.ts'], '', TEST_MAIL_FROM),
      siteWorkerProject(),
    ],
  },
});
