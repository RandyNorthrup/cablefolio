// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createClient, expectAccessible, openPart } from './ui.ts';

// Credential exchange end to end. The owner stores a client login, sends it
// once, and a browser with no cookies opens the link: the first page only asks,
// the press shows the login, and the same link then shows nothing. The owner
// then asks the client's portal account for a login, the client sends one from
// the portal, and the owner accepts it into the vault. Fresh browser contexts
// are the point: a one-time link that needs a session is not one, and a portal
// answer typed into the staff app proves nothing.

const NOT_FOUND = 404;
const VAULT_PASSWORD = 'E2e-Isp-P@ss-shown-once';
const PORTAL_PASSWORD = 'e2e-portal-phrase-for-asks-1';
const ANSWER = 'E2e-Router-P@ss-from-the-client';

test.describe('credential exchange', () => {
  test('a login is sent once, and a client answers a request from the portal', async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `E2E once ${suffix}`;
    await signIn(page);
    await createClient(page, clientName);
    const clientId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    const main = page.getByRole('main');

    // A vault entry to send.
    await openPart(page, 'Credentials');
    const vault = main.getByRole('region', { name: /^Vault/u });
    await vault.getByRole('button', { name: 'Add entry' }).click();
    const entryForm = page.getByRole('form', { name: 'Vault entry' });
    await entryForm.getByLabel('Label').fill('ISP portal');
    await entryForm.getByLabel('Password').fill(VAULT_PASSWORD);
    await entryForm.getByRole('button', { name: 'Save entry' }).click();
    await expect(entryForm).toBeHidden();

    // Send it once: the URL is shown this one time.
    await vault.getByRole('button', { name: 'Send once: ISP portal' }).click();
    const sheet = page.getByRole('dialog', { name: 'Send once: ISP portal' });
    await sheet.getByLabel('Label').fill('For the ISP');
    await sheet.getByRole('button', { name: 'Make the link' }).click();
    const shown = await sheet.getByLabel('One-time link value').textContent();
    const url = (shown ?? '').trim();
    expect(url).toMatch(/\/share\/once\/[\w-]{20,}$/u);
    await expectAccessible(page);
    await sheet.getByRole('button', { name: 'Done' }).click();

    const anonymous = await browser.newContext();
    try {
      const visitor = await anonymous.newPage();
      // Opening asks and shows nothing: a link preview would see only this.
      const asked = await visitor.goto(url);
      expect(asked?.status()).toBe(200);
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(
        'A login was sent to you',
      );
      expect(await visitor.content()).not.toContain(VAULT_PASSWORD);
      expect(await visitor.content()).not.toContain('<script');
      await expectAccessible(visitor);
      // The press shows it, once.
      await visitor.getByRole('button', { name: 'Show the login' }).click();
      await expect(visitor.getByText(VAULT_PASSWORD)).toBeVisible();
      await expectAccessible(visitor);
      const again = await visitor.goto(url);
      expect(again?.status()).toBe(NOT_FOUND);
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(
        'This link is not available',
      );
      expect(await visitor.content()).not.toContain(VAULT_PASSWORD);
      await visitor.close();
    } finally {
      await anonymous.close();
    }

    // The owner's list says it was opened.
    await page.reload();
    const links = main.getByRole('region', { name: /^One-time links/u });
    await expect(links.getByText('For the ISP')).toBeVisible();
    await expect(links.getByText('Opened', { exact: true })).toBeVisible();

    // Ask the client's portal account for a login.
    await addViaSection(page, 'Ask the client', async (form) => {
      await form.getByLabel(/^What you need/u).fill('Router admin');
    });
    const requests = main.getByRole('region', { name: /^Credential requests/u });
    await expect(requests.getByText('Waiting for the client')).toBeVisible();

    const portalUser = `e2e-asks-${suffix}`.toLowerCase().replaceAll(/[^\w.-]/gu, '-');
    const made = await page.request.post('/api/users', {
      headers: { Origin: baseURL ?? '' },
      data: {
        username: portalUser,
        email: '',
        role: 'client',
        password: PORTAL_PASSWORD,
        mustChangePassword: false,
        clientScope: clientId,
      },
    });
    expect(made.status()).toBe(201);

    const portalContext = await browser.newContext();
    try {
      const portal = await portalContext.newPage();
      await portal.goto('/login');
      await signIn(portal, { username: portalUser, password: PORTAL_PASSWORD });
      const askedOf = portal.getByRole('region', { name: /^Logins the team asked for/u });
      await expect(askedOf.getByText('Waiting for you')).toBeVisible();
      await askedOf.getByRole('button', { name: 'Send: Router admin' }).click();
      const answer = portal.getByRole('dialog', { name: 'Send: Router admin' });
      await answer.getByLabel('Username').fill('admin');
      await answer.getByLabel(/^Password/u).fill(ANSWER);
      await expectAccessible(portal);
      await answer.getByRole('button', { name: 'Send to the team' }).click();
      await expect(askedOf.getByText('Sent — the team will check it')).toBeVisible();
      expect(await portal.content()).not.toContain(ANSWER);
      await portal.close();
    } finally {
      await portalContext.close();
    }

    // The answer waits in the vault for review; the owner accepts it.
    await page.reload();
    await expect(vault.getByText('Submitted — review')).toBeVisible();
    await requests.getByRole('button', { name: 'Accept into the vault: Router admin' }).click();
    await expect(requests.getByText('Accepted', { exact: true })).toBeVisible();
    await expect(vault.getByText('Submitted — review')).toBeHidden();
    await expectAccessible(page);
  });
});
