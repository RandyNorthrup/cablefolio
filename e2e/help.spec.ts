// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readAppName } from '../scripts/vite-app-name.ts';
import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';

/** The deployment's name, as wrangler.jsonc sets it and the app shows it. */
const APP_NAME = readAppName();

// The app's pages about itself end to end. Signed out, the sign-in page leads
// to the privacy notice and the accessibility statement, the user guide finds a
// task and opens a page at a section, and What's new names the running release
// — all in a browser with no session. Signed in, the Settings menu and the
// command palette lead to the same pages.

test.describe('help, What’s new, and the trust pages', () => {
  test('are readable signed out, from the sign-in page', async ({ page }) => {
    await page.goto('/login');
    const about = page.getByRole('navigation', { name: 'About this app' });
    await about.getByRole('link', { name: 'Privacy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeVisible();
    await expect(page.getByText('pm_session')).toBeVisible();
    await expectAccessible(page);

    await page
      .getByRole('navigation', { name: 'About this app' })
      .getByRole('link', { name: 'Accessibility' })
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Accessibility statement' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Known gaps' })).toBeVisible();
    await expectAccessible(page);

    await page
      .getByRole('navigation', { name: 'About this app' })
      .getByRole('link', { name: 'User guide' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'User guide' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Find in the guide' }).fill('conflict');
    await page
      .getByRole('list', { name: 'Guide pages' })
      .getByRole('link', { name: 'Settle a conflict' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Offline' })).toBeVisible();
    await expect(page).toHaveURL(/\/help\/offline#settle-a-conflict$/u);
    await expect(
      page.getByRole('heading', { level: 2, name: 'Settle a conflict' }),
    ).toBeInViewport();
    await expectAccessible(page);

    await page
      .getByRole('navigation', { name: 'About this app' })
      .getByRole('link', { name: 'What’s new' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: `About ${APP_NAME}` })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Release' })).toContainText(
      /Release \d+\.\d+\.\d+/u,
    );
    await expect(page.getByText('The server runs the same release.')).toBeVisible();
    await expectAccessible(page);

    // Nothing here signed anyone in.
    const api = await page.request.get('/api/clients');
    expect(api.status()).toBe(401);
  });

  test('are a menu entry and a palette action away once signed in', async ({ page }) => {
    await signIn(page);
    await openSettingsSection(page, 'User guide');
    await expect(page.getByRole('heading', { level: 1, name: 'User guide' })).toBeVisible();
    await page.getByRole('link', { name: new RegExp(`^Back to ${APP_NAME}`, 'u') }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog');
    await palette.getByRole('combobox').fill('guide');
    await palette.getByRole('option', { name: /^Open the user guide/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'User guide' })).toBeVisible();
  });
});
