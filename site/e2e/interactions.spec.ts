// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from './fixtures.ts';

// What the site's script adds, in a real browser against the site's Worker:
// the skip link, the theme button, the folding menu, the help search, "Was
// this helpful?", and the two forms' errors, statuses, and honest refusals.

test.describe('site interactions', () => {
  test('the skip link moves focus to the main content', async ({ page }) => {
    await page.goto('/pricing/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await skip.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });

  test('the theme button cycles system, light, and dark, and the choice survives a new page', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const button = page.locator('[data-theme-toggle]');
    await expect(button).toHaveAccessibleName(/follow the system/u);
    await button.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await button.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.goto('/features/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('[data-theme-toggle]')).toHaveAccessibleName(/Theme: dark/u);
    await page.locator('[data-theme-toggle]').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/u);
  });

  test('on a phone the menu folds away, opens, and closes with Escape', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'mobile-chromium',
      'the menu folds only on a narrow screen',
    );
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeHidden();
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('link', { name: 'Pricing' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('the pricing switch shows monthly or annual prices, with no script at all', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/pricing/');
    const pro = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'Pro' }) });
    await expect(pro.getByText('$25', { exact: true })).toBeVisible();
    await expect(pro.getByText('$250', { exact: true })).toBeHidden();
    await page.getByText('Annual — 2 months free').click();
    await expect(page.getByLabel('Annual — 2 months free')).toBeChecked();
    await expect(pro.getByText('$250', { exact: true })).toBeVisible();
    await expect(pro.getByText('$25', { exact: true })).toBeHidden();
    await context.close();
  });

  test('the help search finds articles by their words and says how many', async ({ page }) => {
    await page.goto('/help/search/?q=offline+sync');
    await expect(
      page.getByRole('status').filter({ hasText: /results? for “offline sync”/u }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'How offline sync works' }).first()).toBeVisible();
    await page.goto('/help/search/?q=zzqx');
    await expect(page.getByText(/Nothing matches “zzqx”/u)).toBeVisible();
  });

  test('"Was this helpful?" sends the answer and thanks the reader', async ({ page }) => {
    await page.goto('/help/offline/');
    const box = page.locator('[data-helpful]');
    await expect(box).toBeVisible();
    await box.getByRole('button', { name: 'Yes' }).click();
    await expect(box.getByRole('status')).toHaveText(/Thank you/u);
  });

  test('the waitlist form names every problem, focuses the summary, and marks the field', async ({
    page,
  }) => {
    await page.goto('/early-access/');
    const submit = page.locator('form[data-form="waitlist"] button[type="submit"]');
    await submit.click();
    const summary = page.locator('[data-error-summary]');
    await expect(summary).toBeFocused();
    await expect(summary).toContainText('Enter work email');
    await expect(page.getByLabel(/Work email/u)).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel(/Work email/u).fill('not-an-address');
    await submit.click();
    await expect(page.locator('#waitlist-email-error')).toHaveText(
      'Enter an email address like name@company.com',
    );
  });

  test('a submission before the spam check has loaded is checked in the page, not posted', async ({
    page,
  }) => {
    // Turnstile's script never arrives, as on a slow connection.
    await page.route('https://challenges.cloudflare.com/**', async () => {
      await new Promise<never>(() => null);
    });
    // The page's load event waits on that script too, so wait for the document alone.
    await page.goto('/early-access/', { waitUntil: 'domcontentloaded' });
    await page.getByLabel(/Work email/u).fill('name@company.com');
    await page.locator('form[data-form="waitlist"] button[type="submit"]').click();
    const summary = page.locator('[data-error-summary]');
    await expect(summary).toBeFocused();
    await expect(summary).toContainText('spam check');
    await expect(page).toHaveURL(/\/early-access\/$/u);
  });

  test('a waitlist sign-up the Worker accepts is announced, and the form clears', async ({
    page,
  }) => {
    await page.route('**/api/waitlist', async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        email: 'ana@example.com',
        turnstileToken: 'e2e-token',
        website: '',
      });
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto('/early-access/');
    await page.getByLabel(/Work email/u).fill('ana@example.com');
    await page.locator('form[data-form="waitlist"] button[type="submit"]').click();
    await expect(page.locator('[data-form-status]')).toHaveText(/You are on the list/u);
    await expect(page.getByLabel(/Work email/u)).toHaveValue('');
  });

  test('a form the Worker cannot accept says so in its own words', async ({ page }) => {
    await page.goto('/support/?topic=security');
    await expect(page.getByLabel(/Topic/u)).toHaveValue('security');
    await page.getByLabel(/Your name/u).fill('Ana Ruiz');
    await page.getByLabel(/^Email/u).fill('ana@example.com');
    await page.getByLabel(/Message/u).fill('The labels page does not print on my phone.');
    await page.locator('form[data-form="contact"] button[type="submit"]').click();
    // The suite's Worker has no Turnstile secret: the honest refusal, not a fake success.
    await expect(page.locator('[data-form-status]')).toHaveText(/not available right now/u);
  });

  test('pages carry the strict CSP, and a markdown twin is served as markdown', async ({
    page,
    request,
  }) => {
    const response = await page.goto('/');
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src 'self' 'sha256-/u);
    expect(csp).not.toContain('unsafe-inline');
    const twin = await request.get('/features/racks-and-elevations.md');
    expect(twin.headers()['content-type']).toBe('text/markdown; charset=utf-8');
    expect(await twin.text()).toMatch(/^# Racks and elevations/u);
  });
});
