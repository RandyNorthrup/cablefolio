// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { SITE_PREVIEW_PORT } from './constants.ts';

// The public website's Playwright suite (npm run site:e2e, after
// npm run site:build): the built pages served by the site's own Worker in
// local workerd (wrangler dev) with its own local D1, on a port and a state
// directory of their own, so it never meets the app's dev server or data.
//
// The Worker runs with Cloudflare's published always-passing Turnstile test
// site key, so the form pages carry the widget's script tag; every test
// answers that script with a local stand-in (site/e2e/fixtures.ts), so the
// suite never reaches the network, and there is no secret, so a form that is
// really sent gets the Worker's honest "forms_unavailable".

const ROOT = path.resolve(import.meta.dirname, '..');
const STATE_DIR = '.wrangler/site-e2e-state';
const BASE_URL = `http://localhost:${String(SITE_PREVIEW_PORT)}`;
/** Cloudflare's documented test site key that always passes; public by design. */
const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';
const SERVER_START_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 120_000;
const EXPECT_TIMEOUT_MS = 10_000;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const isCi = process.env['CI'] !== undefined;

export default defineConfig({
  testDir: path.join(ROOT, 'site', 'e2e'),
  timeout: TEST_TIMEOUT_MS,
  expect: { timeout: EXPECT_TIMEOUT_MS },
  fullyParallel: true,
  forbidOnly: isCi,
  retries: 0,
  reporter: isCi
    ? [
        ['github'],
        ['html', { open: 'never', outputFolder: path.join(ROOT, 'playwright-report', 'site') }],
      ]
    : [['list']],
  outputDir: path.join(ROOT, 'test-results', 'site'),
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: DESKTOP_VIEWPORT } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    cwd: ROOT,
    // Every run starts from an empty database: the forms' per-address limit
    // counts every local request as one address, so rows left by an earlier
    // run would refuse this one's posts.
    command: [
      `node -e "require('node:fs').rmSync('${STATE_DIR}', { recursive: true, force: true })"`,
      `npx wrangler d1 migrations apply cablefolio-site-db --local -c site/wrangler.jsonc --persist-to ${STATE_DIR}`,
      `npx wrangler dev -c site/wrangler.jsonc --port ${String(SITE_PREVIEW_PORT)} --persist-to ${STATE_DIR} --var TURNSTILE_SITE_KEY:${TURNSTILE_TEST_SITE_KEY}`,
    ].join(' && '),
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: SERVER_START_TIMEOUT_MS,
  },
});
