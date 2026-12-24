// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { AxeBuilder } from '@axe-core/playwright';
import { readAppName } from '../scripts/vite-app-name.ts';
import { accountButton, e2eCredentials, signIn, signOut } from './auth.ts';
import { expect, test } from './fixtures.ts';

/** The deployment's name, as wrangler.jsonc sets it and the app shows it. */
const APP_NAME = readAppName();

test.describe('sign in', () => {
  test('an anonymous visit is sent to the login page, which is accessible', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/u);
    await expect(page.getByRole('heading', { level: 1, name: APP_NAME })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('a wrong password shows the server message and keeps the visitor out', async ({ page }) => {
    const { username } = e2eCredentials();
    await page.goto('/login');
    await page.getByLabel('Email or username').fill(username);
    await page.getByLabel('Password').fill('definitely-not-it');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // With Google or Microsoft set up, their buttons have an alert region of
    // their own beside the form's; the form's is the one that speaks here.
    await expect(
      page.getByRole('alert').filter({ hasText: 'Incorrect email, username, or password' }),
    ).toBeVisible();
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/u);
  });

  test('the right password reaches the shell, which is accessible, and sign-out leaves it', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clients');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);

    await signOut(page);
    await expect(page).toHaveURL(/\/login$/u);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/u);
  });

  test('the form works with the keyboard alone', async ({ page, isMobile }) => {
    // Tab traversal into form fields is a desktop keyboard behavior; mobile
    // WebKit does not move focus on Tab, so this runs on the desktop project.
    test.skip(isMobile, 'keyboard traversal is verified on desktop');
    const { username, password } = e2eCredentials();
    await page.goto('/login');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Email or username')).toBeFocused();
    await page.keyboard.type(username);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.keyboard.type(password);
    await page.keyboard.press('Enter');
    await expect(accountButton(page)).toBeVisible();
  });

  test('the session survives a reload', async ({ page }) => {
    await signIn(page);
    await page.reload();
    await expect(accountButton(page)).toBeVisible();
  });
});
