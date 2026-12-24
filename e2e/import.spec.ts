// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { FING_CSV } from '../src/import/fixtures/fing.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, openHistory, openPart, rowList, rowsIn } from './ui.ts';

// Seeding a room from a Fing export: the file is picked, the preset maps
// its columns, a row's type is corrected, the import lands, and the room
// lists the devices with the import in its history.

test.describe('importing devices', () => {
  test('uploads a Fing CSV, maps it, imports it, and shows the devices in the room', async ({
    page,
  }, testInfo) => {
    const clientName = `Import ${testInfo.project.name} ${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);

    await main.getByRole('link', { name: 'Import devices' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /Import devices into Server closet/u }),
    ).toBeVisible();
    await page.getByLabel('Source', { exact: true }).selectOption('fing');
    await page.getByLabel('File', { exact: true }).setInputFiles({
      name: 'fing-scan.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(FING_CSV, 'utf8'),
    });
    await expect(page.getByText('fing-scan.csv', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();

    // The mapping step: the preset's fields, the guessed types, and one override.
    await expect(page.getByLabel('MAC Address fills')).toHaveValue('macAddress');
    await expect(page.getByLabel('Device Type fills')).toHaveValue('type');
    await expect(page.getByLabel('Type for row 2')).toHaveValue('switch');
    await expect(page.getByLabel('Type for row 8')).toHaveValue('other');
    await expect(page.getByText(/MAC address "not a mac" is not one/u)).toBeVisible();
    await page.getByLabel('Type for row 8').selectOption('controller');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Import 8 devices' }).click();

    await expect(page.getByRole('heading', { name: '8 devices added from 8 rows' })).toBeVisible();
    const added = page.getByRole('list', { name: 'Added' });
    await expect(added.getByRole('link')).toHaveCount(8);
    await expect(added.getByRole('link', { name: 'Core, 24 ports' })).toBeVisible();
    // The blank name got a generated one, and the row without a MAC still came in.
    await expect(added.getByRole('link', { name: 'ap-lobby' })).toBeVisible();
    await expect(added.getByRole('link', { name: 'Mystery box' })).toBeVisible();
    await expectAccessible(page);

    // Back in the room: the devices are listed, and the history sums the import up.
    await page.getByRole('link', { name: 'Go to Server closet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
    const items = rowList(page, 'Devices');
    await expect(items.getByRole('link')).toHaveCount(8);
    // The facts sit beside the name in the row, in their own columns on a
    // desktop, so the row is what carries the corrected type and the address
    // the file brought in.
    await expect(rowsIn(items).filter({ hasText: 'Mystery box' })).toContainText('Controller');
    await expect(rowsIn(items).filter({ hasText: 'Core, 24 ports' })).toContainText('10.0.0.2');
    const history = await openHistory(page);
    await expect(history.getByText('8 devices from a Fing export')).toBeVisible();
    await openPart(page, 'Overview');

    // The same file again: every row is already on the property by its MAC, bar the one without.
    await main.getByRole('link', { name: 'Import devices' }).click();
    await page.getByLabel('Source', { exact: true }).selectOption('fing');
    await page.getByLabel("Or paste the file's contents").fill(FING_CSV);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Import 8 devices' }).click();
    await expect(page.getByRole('heading', { name: '1 device added from 8 rows' })).toBeVisible();
    const skipped = page.getByRole('list', { name: 'Skipped' });
    await expect(skipped.getByRole('listitem')).toHaveCount(7);
    await expect(
      skipped.getByText(/Row 2: MAC address aa:bb:cc:00:00:02 is already on Core, 24 ports/u),
    ).toBeVisible();
  });
});
