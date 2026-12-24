// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { COMMITTED_CONFIG, CONFIG_VARIABLE } from './scripts/deploy-config.ts';

// The docs and QC screenshot runs (e2e/docs/run.ts) give their dev server its
// own port and its own local D1/R2 directory, so a run never touches the
// developer's data; unset, the suite runs on 5173 against .wrangler/state.
const DEFAULT_DEV_SERVER_PORT = 5173;
const DEV_SERVER_PORT = Number(process.env['PM_DEV_PORT'] ?? String(DEFAULT_DEV_SERVER_PORT));
const STATE_DIR = process.env['PM_STATE_DIR'];
const BASE_URL = `http://localhost:${String(DEV_SERVER_PORT)}`;
// The screenshot specs under e2e/docs run in the docs project, which exists
// only for those runs, so neither `npm run test:e2e` nor CI ever picks them up.
const DOCS_SHOTS = process.env['DOCS_SHOTS'] === '1';
const DOCS_SPECS = '**/docs/**';
const MIGRATE_COMMAND =
  STATE_DIR === undefined
    ? 'npm run db:migrate:local'
    : `npm run db:migrate:local -- --persist-to "${STATE_DIR}"`;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const SERVER_START_TIMEOUT_MS = 120_000;
// A docs run often starts from an empty state directory, and applying every
// migration to it has been timed at about a minute before Vite even starts.
const DOCS_SERVER_START_TIMEOUT_MS = 300_000;
// The site-mapping journey makes dozens of round trips through the local
// workerd under phone emulation; 30 s is not enough for it.
const TEST_TIMEOUT_MS = 120_000;
// A single expectation waits at most this long: the dev server's first
// WebKit request after a cold Vite transform, plus a PBKDF2 sign-in, has
// been seen to take over the 5 s default. A ceiling, not a delay.
const EXPECT_TIMEOUT_MS = 15_000;
// The journeys run on the committed configuration, whatever deployment this
// checkout is set up for (scripts/deploy-config.ts); the dev server started
// below and the specs' own reads of the app's name both inherit it.
process.env[CONFIG_VARIABLE] ??= COMMITTED_CONFIG;
const E2E_ENV_FILE = '.env.e2e';
const isCi = process.env['CI'] !== undefined;

/**
 * The journeys sign in with the dev server's real credentials. CI exports
 * E2E_USERNAME/E2E_PASSWORD from the secrets generator; locally the same
 * generator writes them to .env.e2e (gitignored). Missing credentials are
 * reported by e2e/global-setup.ts when a run starts, not here: tools such as
 * knip import this config without any intention of running the suite.
 */
function loadCredentialsIntoEnv(): void {
  if (process.env['E2E_USERNAME'] !== undefined && process.env['E2E_PASSWORD'] !== undefined) {
    return;
  }
  const file = path.join(import.meta.dirname, E2E_ENV_FILE);
  if (!existsSync(file)) {
    return;
  }
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const separator = line.indexOf('=');
    if (separator > 0 && !line.startsWith('#')) {
      process.env[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
    }
  }
}

loadCredentialsIntoEnv();

// Journeys run against the real Vite + workerd dev server with the local D1.
// Tests share one database, so they run serially and each test creates the
// data it needs under a unique name rather than assuming a clean slate.
export default defineConfig({
  testDir: './e2e',
  testIgnore: DOCS_SPECS,
  timeout: TEST_TIMEOUT_MS,
  expect: { timeout: EXPECT_TIMEOUT_MS },
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCi,
  retries: 0,
  reporter: isCi
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: DOCS_SHOTS
    ? [
        // Viewports, themes, and pixel ratios are chosen per shot by the spec.
        {
          name: 'docs',
          testDir: './e2e/docs',
          testIgnore: [],
          use: { ...devices['Desktop Chrome'] },
        },
      ]
    : [
        // Phone is the primary sign-off target (brief: phone-first).
        { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
        { name: 'mobile-webkit', use: { ...devices['iPhone 14'] } },
        {
          name: 'desktop-chromium',
          use: { ...devices['Desktop Chrome'], viewport: DESKTOP_VIEWPORT },
        },
      ],
  webServer: {
    command: `${MIGRATE_COMMAND} && npm run dev`,
    url: BASE_URL,
    // A docs run always starts its own server, so it can never borrow one
    // that is serving the developer's data.
    reuseExistingServer: !isCi && !DOCS_SHOTS,
    timeout: DOCS_SHOTS ? DOCS_SERVER_START_TIMEOUT_MS : SERVER_START_TIMEOUT_MS,
  },
});
