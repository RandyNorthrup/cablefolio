// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addViaSection,
  createRoom,
  expectAccessible,
  followCrumb,
  openPart,
  settled,
} from './ui.ts';

// Gap 22 end to end: the owner makes a read-only share link on a property
// page, a browser with no cookies at all opens it and sees the report, the
// owner revokes it, and the same browser is then turned away. The second
// browser context is the point of the journey — a link that only works
// while a session happens to be open is not a share link.

const NOT_FOUND = 404;

test.describe('share links', () => {
  test('a link opens the report in a fresh browser and stops working once revoked', async ({
    page,
    browser,
  }, testInfo) => {
    const clientName = `E2E share ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    // Back up to the property, where the Share section lives.
    await followCrumb(page, 'Clinic');
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();

    const main = page.getByRole('main');
    await openPart(page, 'Reports');
    await expect(main.getByText('No live share links.')).toBeVisible();
    await addViaSection(page, 'New share link', async (form) => {
      await form.getByLabel('Label').fill('For the landlord');
      await form.getByRole('textbox', { name: 'Expires in (days)' }).fill('7');
    });

    // The URL is shown once, with the warning, and the row is listed.
    const reveal = main.getByRole('group', { name: 'Share link' });
    await expect(reveal.getByRole('alert')).toContainText('It is not shown again');
    const shown = await reveal.getByLabel('Share link value').textContent();
    const url = (shown ?? '').trim();
    expect(url).toMatch(/\/share\/[\w-]{20,}$/u);
    const links = main.getByRole('list', { name: 'Share links' });
    await expect(links.getByRole('listitem')).toHaveCount(1);
    await expect(links).toContainText('For the landlord');
    await expect(links).toContainText('0 views');
    await expectAccessible(page);

    // A brand-new context: no cookie, no storage, nothing but the URL.
    const anonymous = await browser.newContext();
    try {
      const visitor = await anonymous.newPage();
      const opened = await visitor.goto(url);
      expect(opened?.status()).toBe(200);
      await expect(visitor.getByRole('heading', { level: 1 })).toContainText(clientName);
      await expect(visitor.getByText(/Shared read-only copy · expires/u)).toBeVisible();
      await expect(visitor.getByText('Server closet')).toBeVisible();
      expect(await visitor.content()).not.toContain('<script');
      // The same link's photo gallery, reached from the report.
      await visitor.getByRole('link', { name: 'Photo gallery' }).click();
      await expect(visitor.getByRole('heading', { level: 1 })).toContainText('— photos');
      await expect(visitor.getByText(/Shared read-only copy · expires/u)).toBeVisible();
      await visitor.getByRole('link', { name: 'Back to the report' }).click();
      await expect(visitor.getByRole('heading', { level: 1 })).toContainText(clientName);
      // Nothing else on the site opens without signing in.
      const api = await visitor.request.get('/api/clients');
      expect(api.status()).toBe(401);
      await visitor.close();

      // Every view is counted back on the property page: the report, the
      // gallery, and the report again.
      await page.reload();
      await expect(main.getByRole('list', { name: 'Share links' })).toContainText('3 views');
      await settled(page);

      await main.getByRole('button', { name: 'Revoke For the landlord' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
      await expect(main.getByText('No live share links.')).toBeVisible();
      await expect(main.getByText('Expired and revoked (1)')).toBeVisible();

      const after = await anonymous.newPage();
      const refused = await after.goto(url);
      expect(refused?.status()).toBe(NOT_FOUND);
      await expect(after.getByText('This link is not available')).toBeVisible();
      await expect(after.getByText('Server closet')).toBeHidden();
      await after.close();
    } finally {
      await anonymous.close();
    }
  });
});
