// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addPatchPanel,
  createRoom,
  expectAccessible,
  openNewRack,
  openPortsTable,
  openRackDevice,
} from './ui.ts';

// Panel depth on the ports screen: a rear port can be given several breakout
// positions, and a panel can be built of cassettes whose ports add up to the
// panel's capacity and name and number its ports. This is plain form work — no
// pointer drag — so it runs at every width.

test.describe('multi-position ports and modular cassettes (I2/I3/I4)', () => {
  test('gives a rear port breakout legs the faceplate then names', async ({ page }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Breakout ${suffix}`);
    await openNewRack(page, 'Rack B', '12');
    await addPatchPanel(page, 'MPO panel', '24');

    await openRackDevice(page, 'MPO panel');
    const table = await openPortsTable(page);
    // Turn port 1 into a 4-leg MPO and save.
    await table.getByRole('textbox', { name: 'Port 1 positions' }).fill('4');
    await page.getByRole('button', { name: 'Save ports' }).click();

    const plate = page.getByRole('group', { name: 'MPO panel faceplate' });
    await expect(plate.getByRole('button', { name: /^Port 1: free, 4 positions/u })).toBeVisible();
    await expectAccessible(page);
  });

  test('builds a panel of cassettes that number and name its ports', async ({ page }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Cassettes ${suffix}`);
    await openNewRack(page, 'Rack C', '12');
    await addPatchPanel(page, 'Cassette panel', '24');

    await openRackDevice(page, 'Cassette panel');
    await openPortsTable(page);
    const cassettes = page.getByRole('region', { name: 'Cassettes' });
    await expect(cassettes).toBeVisible();
    await cassettes.getByRole('button', { name: 'Add cassette' }).click();
    await cassettes.getByRole('textbox', { name: 'Cassette 1 name' }).fill('Voice');
    await cassettes.getByRole('textbox', { name: 'Cassette 1 ports' }).fill('6');
    await cassettes.getByRole('button', { name: 'Save cassettes' }).click();

    // The panel now takes its six ports from the cassette, each named by it,
    // and no seventh port exists.
    const plate = page.getByRole('group', { name: 'Cassette panel faceplate' });
    await expect(plate.getByRole('button', { name: /^Port 1: free, Voice/u })).toBeVisible();
    await expect(plate.getByRole('button', { name: /^Port 7:/u })).toHaveCount(0);
    await expectAccessible(page);
  });
});
