// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, type Locator, type Page } from '@playwright/test';
import { sessionStatusSchema, shownName } from '../shared/schemas/user.ts';

/** Credentials are placed in the environment by playwright.config.ts. */
export function e2eCredentials(): { username: string; password: string } {
  const username = process.env['E2E_USERNAME'];
  const password = process.env['E2E_PASSWORD'];
  if (username === undefined || password === undefined) {
    throw new Error('E2E_USERNAME and E2E_PASSWORD are not set; see playwright.config.ts');
  }
  return { username, password };
}

/** The password step of the real form; what follows depends on the account. */
export async function submitPassword(
  page: Page,
  { username, password }: { username: string; password: string },
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email or username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/**
 * How long the shell is waited for once the password is sent. The Worker
 * stretches a password with PBKDF2, and a sign-in early in a run lands while
 * the dev server is still compiling the modules the page asks for next; the
 * two together have been timed at over fourteen seconds, past the suite's own
 * 15 s ceiling, on a run where nothing was wrong. A ceiling, not a delay: the
 * wait ends the moment the shell is there.
 */
const SIGN_IN_TIMEOUT_MS = 45_000;

/** Sign in through the real form (the e2e login unless told otherwise) and wait for the shell. */
export async function signIn(
  page: Page,
  credentials: { username: string; password: string } = e2eCredentials(),
): Promise<void> {
  await submitPassword(page, credentials);
  await expect(accountButton(page)).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
}

/**
 * The avatar's button in the header, which opens the account menu: the shell's
 * sign that someone is signed in.
 */
export function accountButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: /^Account: /u });
}

/**
 * The signed-in account as every page names it — the display name, else the
 * username (`shownName`) — read from the session the shell itself reads, so a
 * journey matches the history and the header whatever the e2e login is called.
 */
export async function shownAccountName(page: Page): Promise<string> {
  const response = await page.request.get('/api/auth/session');
  expect(response.ok()).toBe(true);
  const session = sessionStatusSchema.parse(await response.json());
  return shownName({ username: session.username ?? '', displayName: session.displayName });
}

/** Sign out from the account menu, and wait for the sign-in form. */
export async function signOut(page: Page): Promise<void> {
  await accountButton(page).click();
  await page
    .getByRole('group', { name: 'Account' })
    .getByRole('button', { name: 'Sign out' })
    .click();
  await expect(page.getByLabel('Email or username')).toBeVisible();
}

/** The Settings page, from the gear in the header. */
export async function openSettings(page: Page): Promise<void> {
  await page.getByRole('banner').getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
}

/**
 * A section of Settings, chosen from the Settings page's own list, which a
 * phone shows as well as a desktop (the rail beside it is desktop-only). A
 * row is named by its name and then its line, so the name leads.
 */
export async function openSettingsSection(page: Page, section: string): Promise<void> {
  await openSettings(page);
  await page
    .getByRole('main')
    .getByRole('link')
    .filter({ has: page.getByText(section, { exact: true }) })
    .click();
}

/** A unique, valid username for a throwaway account named after the test. */
export function throwawayUsername(prefix: string, projectName: string): string {
  return `${prefix}-${projectName}-${String(Date.now())}`
    .toLowerCase()
    .replaceAll(/[^\w.-]/gu, '-');
}
