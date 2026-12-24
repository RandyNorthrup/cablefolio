// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createRoom, expectAccessible, openNewRack, rowList, rowsIn } from './ui.ts';

// Rack reservations, the desktop inspector, and copy/delete of a device. The
// reservation journey runs on every device; the inspector and its shortcuts
// need the width the desktop project gives, so they are skipped on the phones.

test.describe('rack reservations and the inspector', () => {
  test('reserves units, draws them, overrides a clash, and releases them', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Reserve ${suffix}`);
    await openNewRack(page, 'Rack 1', '6');

    // Reserve the top unit of the empty rack, where the first device would land.
    await addViaSection(page, 'Reserve units', async (form) => {
      await form.getByLabel('Reserved for').fill('Future switch');
      // The numeric fields carry a stepper whose buttons also name the unit,
      // so match the input exactly.
      await form.getByLabel('Lowest unit', { exact: true }).fill('6');
      await form.getByLabel('Highest unit', { exact: true }).fill('6');
    });
    await expect(page.getByRole('list', { name: 'Reserved units' })).toContainText('Future switch');
    // The band is drawn on the elevation, distinct from a device.
    await expect(page.getByRole('listitem', { name: 'Reserved U6: Future switch' })).toBeVisible();
    await expectAccessible(page);

    // Adding a device onto the reserved unit offers a clear override.
    await page.getByRole('button', { name: 'Add device' }).click();
    const form = page.getByRole('form', { name: 'Add device' });
    await form.getByLabel('Type', { exact: true }).selectOption('blank_panel');
    await form.getByLabel('Name').fill('Filler');
    await form.getByLabel('Height (U)').selectOption('1');
    await form.getByRole('button', { name: 'Add device' }).click();
    const prompt = page.getByRole('dialog', { name: 'Place on reserved units?' });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Place anyway' }).click();
    await expect(rowList(page, 'Mounted devices')).toContainText('Filler');

    // Release the reservation.
    const reserved = page.getByRole('list', { name: 'Reserved units' });
    await reserved.getByRole('button', { name: /Release/u }).click();
    const release = page.getByRole('dialog', { name: /Release/u });
    await release.getByRole('button', { name: 'Release' }).click();
    await expect(main.getByText('No units reserved')).toBeVisible();
  });

  test('selects a device in the desktop inspector, then copies and deletes it', async ({
    page,
  }, testInfo) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the inspector is a desktop-only panel');
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Inspect ${suffix}`);
    await openNewRack(page, 'Rack 1', '12');
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core');
      await form.getByLabel('Height (U)').selectOption('1');
      await form.getByLabel('Port count', { exact: true }).selectOption('24');
    });

    // A device's settings open beside the drawing once it is selected.
    const inspector = page.getByRole('complementary', { name: 'Rack inspector' });
    await expect(inspector.getByRole('heading', { name: 'Core' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings for Core' }).click();
    await expect(inspector.getByRole('heading', { name: 'Core' })).toBeVisible();
    await expectAccessible(page);

    // Copy then paste makes a second device; delete removes the selected one.
    await page.getByRole('button', { name: 'Copy device' }).click();
    await page.getByRole('button', { name: 'Paste device' }).click();
    const contents = rowList(page, 'Mounted devices');
    await expect(rowsIn(contents)).toHaveCount(2);

    await page.getByRole('button', { name: 'Settings for Core' }).first().click();
    await page.getByRole('button', { name: 'Delete device' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete Core?' });
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(rowsIn(contents)).toHaveCount(1);
  });
});
