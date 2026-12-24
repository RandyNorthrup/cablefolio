// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRunFromPanel,
  backTo,
  closetPanelAndRoomAp,
  expectAccessible,
  headerFact,
  openMoreActions,
  openPart,
  rowList,
} from './ui.ts';
import type { Page } from '@playwright/test';

// The recycle bin and the links a delete takes with it: a run
// with a device at both ends is a link; deleting the run takes the link, and
// restoring the run makes it again, so both devices show it as before.

/** From the Office: the run's page, which says the link it carries. */
async function openRun(page: Page): Promise<void> {
  await rowList(page, 'Cable runs').getByRole('link', { name: /D-01/u }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'D-01' })).toBeVisible();
  await expect(headerFact(page, 'Carries')).toHaveText('Panel A port 1 ↔ AP Front');
}

test.describe('the recycle bin and links', () => {
  test('a restored run links its two devices again', async ({ page }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Bin ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await closetPanelAndRoomAp(page, clientName, 'Office');
    await addRunFromPanel(page, {
      label: 'D-01',
      port: '1',
      goesTo: 'Access point: AP Front (Office)',
    });

    // The run carries the link, and its own page says so.
    await openRun(page);

    // Deleting the run takes the link with it (Delete sits under More, as on
    // every node page).
    await openMoreActions(page);
    await page.getByRole('button', { name: 'Delete D-01' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Office' })).toBeVisible();
    await main.getByRole('link', { name: /AP Front/u }).click();
    await openPart(page, 'Connections');
    await expect(page.getByText('No links yet', { exact: false })).toBeVisible();
    const devicePage = page.url();

    // Restoring the run from the bin makes the link again. The bin holds
    // every journey's leftovers, so the entry is the one from this client;
    // once restored it leaves the list, and the device page shows the link.
    await openSettingsSection(page, 'Recycle bin');
    await expect(page.getByRole('heading', { level: 1, name: 'Recycle bin' })).toBeVisible();
    await expectAccessible(page);
    const entry = page.getByRole('listitem').filter({ hasText: clientName });
    await entry.getByRole('button', { name: 'Restore D-01' }).click();
    await expect(entry.getByRole('button', { name: 'Restore D-01' })).toBeHidden();
    // Back to the device (Settings is a page on the way to the bin).
    await page.goto(devicePage);
    await expect(page.getByRole('heading', { level: 1, name: 'AP Front' })).toBeVisible();
    const links = page.getByRole('list', { name: 'Links' });
    await expect(links).toContainText('Panel A port 1');
    await expect(links).toContainText('via D-01');
    await backTo(page, 'Office');
    await openRun(page);
  });
});
