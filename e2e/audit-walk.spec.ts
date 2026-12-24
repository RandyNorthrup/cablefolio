// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  createRoom,
  expectAccessible,
  headerFact,
  keepClinicOffline,
  openMoreActions,
} from './ui.ts';

// The audit walk, the way a technician does it: keep the site on the phone,
// walk into the basement with no signal, start the audit, check what is passed,
// finish, and let the walk land once the signal comes back — the room then says
// when it was last verified and by whom.
//
// Only the Chromium projects run it: WebKit's driver does not honor
// `setOffline` on the context (see offline.spec.ts).

const OFFLINE_PROJECTS = new Set(['desktop-chromium', 'mobile-chromium']);
const OFFLINE_SAVED = 'Saved offline; will sync';

test.describe('audit walk', () => {
  test('walk a kept site with no signal and see the stamps land', async ({
    page,
    context,
  }, testInfo) => {
    test.skip(
      !OFFLINE_PROJECTS.has(testInfo.project.name),
      'setOffline is honored on Chromium contexts only',
    );
    const clientName = `E2E audit ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    const status = page.getByRole('region', { name: 'App status' });

    // Keep the property, and open its walk once with a signal so the page is on the device.
    await keepClinicOffline(page);
    await openMoreActions(page);
    await page.getByRole('link', { name: 'Audit walk' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Audit walk' })).toBeVisible();
    const visit = page.getByRole('region', { name: 'This visit', exact: true });
    await expect(visit).toContainText('This property has never been audited.');
    await expectAccessible(page);

    // --- no signal from here -------------------------------------------
    await context.setOffline(true);
    await expect(status.getByText(/You.re offline/u)).toBeVisible();
    await visit.getByRole('button', { name: 'Start audit' }).click();
    await expect(visit).toContainText('Audit under way since');
    const notSeen = page.getByRole('region', { name: 'Not yet seen this visit' });
    await expect(notSeen.getByRole('region', { name: 'Server closet' })).toBeVisible();
    await notSeen.getByRole('button', { name: 'Seen: Server closet' }).click();
    await expect(page.getByText(OFFLINE_SAVED, { exact: true }).first()).toBeVisible();
    await expect(notSeen).toContainText('Everything has been seen this visit');
    await expect(page.getByRole('list', { name: 'Seen this visit' })).toContainText(
      'Server closet',
    );
    await visit.getByRole('button', { name: 'Finish audit' }).click();
    const confirm = page.getByRole('group', { name: 'Confirm: Finish the audit?' });
    await expect(confirm).toContainText('1 seen, 0 not seen this visit.');
    await confirm.getByRole('button', { name: 'Finish audit' }).click();
    await expect(page.getByText('Audit finished: 1 seen, 0 not seen.')).toBeVisible();

    // --- the signal is back ----------------------------------------------
    await context.setOffline(false);
    await expect(status.getByText(/You.re offline/u)).toBeHidden();
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
    // The queue drains in the background; the stamp is there once it has.
    await expect(async () => {
      await page.reload();
      await expect(headerFact(page, 'Last verified')).toContainText(/\d{4}/u);
    }).toPass();
  });
});
