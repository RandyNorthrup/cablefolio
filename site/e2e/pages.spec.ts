// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { expectAccessible } from '../../e2e/ui.ts';
import { expect, sitemapPaths, test } from './fixtures.ts';

// Every page the sitemap lists, plus the 404 page, as a visitor gets it: it
// answers, it has one h1 and its title, axe finds nothing in the light or the
// dark theme, and it never scrolls sideways — on a 393-pixel phone, and on a
// 3440-pixel ultrawide, where its content keeps a readable width.

const PAGES = sitemapPaths();
const PHONE = { width: 393, height: 852 };
const ULTRAWIDE = { width: 3440, height: 1440 };
/** The widest any page's main content may run on an ultrawide screen, in CSS pixels. */
const READABLE_MAX = 1600;

test.describe('every page', () => {
  for (const path of PAGES) {
    test(`${path} answers, has one h1, and passes axe in both themes`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page).toHaveTitle(/Cablefolio/u);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await expectAccessible(page);
      }
    });
  }

  test('an unknown address answers 404 with the not-found page, which passes axe', async ({
    page,
  }) => {
    const response = await page.goto('/no-such-page/');
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('heading', { level: 1, name: 'That page is not here' }),
    ).toBeVisible();
    await expectAccessible(page);
  });
});

test.describe('layout from a phone to an ultrawide', () => {
  test('no page scrolls sideways at 393 or 3440 pixels, and content keeps a readable width', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop-chromium',
      'sizes are set explicitly; one project is enough',
    );
    for (const size of [PHONE, ULTRAWIDE]) {
      await page.setViewportSize(size);
      for (const path of PAGES) {
        await page.goto(path);
        const widths = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
          main: Math.max(
            ...[...document.querySelectorAll('main .container')].map(
              (element) => element.getBoundingClientRect().width,
            ),
          ),
        }));
        expect(widths.scroll, `${path} at ${String(size.width)}`).toBeLessThanOrEqual(
          widths.client,
        );
        if (size === ULTRAWIDE) {
          expect(widths.main, `${path} content width at ${String(size.width)}`).toBeLessThanOrEqual(
            READABLE_MAX,
          );
        }
      }
    }
  });
});
