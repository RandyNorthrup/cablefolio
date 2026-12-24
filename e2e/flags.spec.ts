// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible } from './ui.ts';

// Pinned flags: a danger note pinned on the property is a banner on the
// property page and on the room below it, can be hidden for the view and
// brought back, stands as a "Needs attention" row, and is cleared by unpinning
// it from the notes log.

const FLAG = 'Gate code changed to 4417';

test.describe('pinned flags', () => {
  test('a pinned danger note is a banner below it and an attention row until unpinned', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E flags ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    const main = page.getByRole('main');

    // Pin a danger note on the property.
    await page.getByRole('link', { name: 'Clinic', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    const notes = page.getByRole('region', { name: 'Notes' });
    await notes.getByRole('button', { name: 'Write a note' }).click();
    const form = notes.getByRole('form', { name: 'Add note' });
    await form.getByLabel('New note').fill(FLAG);
    await form
      .getByRole('group', { name: 'Level' })
      .getByRole('button', { name: 'Danger' })
      .click();
    await form.getByRole('checkbox', { name: /Pin as a flag/u }).check();
    await form.getByRole('button', { name: 'Add note' }).click();
    const banner = page.getByRole('region', { name: 'Flags' });
    await expect(banner).toContainText(FLAG);
    await expect(banner).toContainText('Pinned on this property');

    // The room below the property wears it too, and it hides for this view only.
    await main.getByRole('link', { name: 'Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
    await expect(banner).toContainText(FLAG);
    await expect(banner).toContainText('Pinned on Clinic (property)');
    await expectAccessible(page);
    await banner.getByRole('button', { name: /Hide this flag for now/u }).click();
    await expect(banner).toContainText('1 flag hidden for now.');
    await banner.getByRole('button', { name: 'Show it' }).click();
    await expect(banner).toContainText(FLAG);

    // An open danger flag needs attention.
    await page.goto('/attention#danger-flags');
    const flags = page.getByRole('region', { name: 'Danger flags' });
    await expect(flags).toContainText(`Danger · ${FLAG}`);

    // Unpinning it from the notes log clears the banner.
    await page.goBack();
    await page.getByRole('link', { name: 'Clinic', exact: true }).click();
    await notes
      .getByRole('button', { name: /^Flag the note from/u })
      .first()
      .click();
    const sheet = page.getByRole('form', { name: 'Flag this note' });
    await sheet.getByRole('checkbox', { name: /Pin as a flag/u }).uncheck();
    await sheet.getByRole('button', { name: 'Save flag' }).click();
    await expect(page.getByRole('region', { name: 'Flags' })).toBeHidden();
  });
});
