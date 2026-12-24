// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  accountButton,
  openSettings,
  openSettingsSection,
  signIn,
  signOut,
  submitPassword,
  throwawayUsername,
} from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, expectAccessible, openClient, openMoreActions } from './ui.ts';

// Accounts and roles: the owner adds a user with a generated password, the
// user replaces that handover password at first sign-in, builds, cannot
// delete a client, changes their own password from their profile, and is
// removed by the owner afterwards.

test.describe('accounts', () => {
  test('the owner adds a user who sets their own password, can build but not delete, then is removed', async ({
    page,
  }, testInfo) => {
    const username = throwawayUsername('user', testInfo.project.name);
    const clientName = `Acct ${username}`;
    await signIn(page);

    // Settings leads the owner to the accounts page
    await openSettingsSection(page, 'Accounts');
    await expect(page.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Accounts' })).toContainText('(you)');
    await expectAccessible(page);

    // Add a user with a generated first password, shown so it can be passed on
    let firstPassword = '';
    await addViaSection(page, 'Add account', async (form) => {
      await form.getByLabel('Username').fill(username);
      await form.getByLabel('Role').selectOption('user');
      await form.getByRole('button', { name: 'Generate a password' }).click();
      firstPassword = await form.getByLabel('First password').inputValue();
      expect(firstPassword.length).toBeGreaterThan(0);
    });
    await expect(page.getByRole('list', { name: 'Accounts' })).toContainText(username);
    await signOut(page);

    // The handover password opens only the screen that replaces it; the
    // policy is checked there before anything is sent.
    const ownPassword = `own-${firstPassword}`;
    await submitPassword(page, { username, password: firstPassword });
    await expect(page.getByRole('heading', { name: 'Set your own password' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await expectAccessible(page);
    const setForm = page.getByRole('form', { name: 'Set password' });
    await setForm.getByLabel('Current password').fill(firstPassword);
    await setForm.getByLabel('New password', { exact: true }).fill(`${username}-is-me`);
    await setForm.getByLabel('Confirm new password').fill(`${username}-is-me`);
    await setForm.getByRole('button', { name: 'Set password' }).click();
    await expect(setForm.getByRole('alert')).toHaveText('Must not contain the username');
    await setForm.getByLabel('New password', { exact: true }).fill(ownPassword);
    await setForm.getByLabel('Confirm new password').fill(ownPassword);
    await setForm.getByRole('button', { name: 'Set password' }).click();
    await expect(accountButton(page)).toBeVisible();

    // The user builds a client but is offered no way to delete it
    await addViaSection(page, 'Add client', async (form) => {
      await form.getByLabel('Client name').fill(clientName);
    });
    await openClient(page, clientName);
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
    // Not even behind the header's More button, where Delete lives.
    await expect(
      page.getByRole('button', { name: `Delete ${clientName}`, includeHidden: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Edit client` })).toBeVisible();

    // Changing their own password (on the profile page) needs the current one, then works
    const nextPassword = `next-${firstPassword}`;
    await openSettings(page);
    await expect(page.getByRole('link', { name: /^Accounts/u })).toHaveCount(0);
    // The profile is the avatar's, not a section of Settings.
    await accountButton(page).click();
    await page
      .getByRole('group', { name: 'Account' })
      .getByRole('link', { name: 'Profile' })
      .click();
    const form = page.getByRole('form', { name: 'Change password' });
    await form.getByLabel('Current password').fill(ownPassword);
    await form.getByLabel('New password', { exact: true }).fill(nextPassword);
    await form.getByLabel('Confirm new password').fill(nextPassword);
    await form.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Password changed')).toBeVisible();
    await signOut(page);
    // The handover password is long gone; the chosen one signs straight in.
    await signIn(page, { username, password: nextPassword });
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await signOut(page);

    // The owner tidies up: the client, then the account
    await signIn(page);
    await openClient(page, clientName);
    await openMoreActions(page);
    await page.getByRole('button', { name: `Delete ${clientName}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await openSettingsSection(page, 'Accounts');
    // Remove is behind the row's More, last and in the danger color.
    await page.getByRole('button', { name: `More actions: ${username}`, exact: true }).click();
    await page
      .getByRole('group', { name: `More actions: ${username}`, exact: true })
      .getByRole('button', { name: `Remove ${username}`, exact: true })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Accounts' })).not.toContainText(username);
  });
});
