// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test as base } from '@playwright/test';

// Every site test answers Turnstile's script with a stand-in that renders no
// widget and hands the form a token at once, so the suite never reaches
// challenges.cloudflare.com and axe never reads a third-party frame.

const TURNSTILE_STAND_IN = `window.turnstile = {
  render: function (element, options) { setTimeout(function () { options.callback('e2e-token'); }, 0); return 'e2e-widget'; },
  reset: function () {}
};`;

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('https://challenges.cloudflare.com/**', async (route) => {
      await route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STAND_IN });
    });
    await use(page);
  },
});

export { expect } from '@playwright/test';

/** Every indexable page, from the built sitemap, as paths. */
export function sitemapPaths(): string[] {
  const sitemap = readFileSync(
    path.resolve(import.meta.dirname, '..', 'dist', 'sitemap.xml'),
    'utf8',
  );
  return [...sitemap.matchAll(/<loc>https:\/\/cablefolio\.com([^<]*)<\/loc>/gu)].map(
    (match) => match[1] ?? '/',
  );
}
