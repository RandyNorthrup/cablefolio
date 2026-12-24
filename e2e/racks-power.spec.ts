// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRackSwitch,
  addViaSection,
  backTo,
  createRoom,
  expectAccessible,
  headerSearch,
  openNewRack,
  openPart,
  openPortsTable,
  openRackDevice,
} from './ui.ts';

// Racks, ports, power, and the estate tables. A
// rack numbered from the top, a room's racks side by side, a switch stack, a
// transceiver in a cage, a UPS's load against its capacity, and a bulk edit
// from the Resources table, each through the real forms, every page checked
// with axe.

test.describe('racks, stacks, ports, power, and bulk edit', () => {
  test('numbers a rack from the top, stacks two switches, and draws the racks side by side', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Stacks ${suffix}`);
    await openNewRack(page, 'Rack 1', '12');
    await addRackSwitch(page, 'SW1', '24');
    await addRackSwitch(page, 'SW2', '24');

    // From the bottom, the top switch is U12; from the top, it is U1.
    const elevation = page.getByRole('list', { name: 'Rack elevation' });
    await expect(elevation.getByRole('listitem', { name: /^SW1, 1U, U12$/u })).toBeVisible();
    await page.getByRole('button', { name: 'Edit rack' }).click();
    const rackForm = page
      .getByRole('dialog', { name: 'Edit rack' })
      .getByRole('form', { name: 'Save rack' });
    await rackForm.getByLabel('U numbering').selectOption('top');
    await rackForm.getByRole('button', { name: 'Save rack' }).click();
    await expect(rackForm).toBeHidden();
    await expect(elevation.getByRole('listitem', { name: /^SW1, 1U, U1$/u })).toBeVisible();
    await expect(elevation.getByRole('listitem', { name: /^SW2, 1U, U2$/u })).toBeVisible();
    await expectAccessible(page);

    // SW1 and SW2 made one stack from SW1's page, SW2 its master.
    await openRackDevice(page, 'SW1');
    await openPart(page, 'Connections');
    await addViaSection(page, 'Make a stack', async (form) => {
      await form.getByLabel('Stack name').fill('Core stack');
      await form.getByLabel('Add a switch').selectOption({ label: 'SW2' });
      await form.getByLabel('Master').selectOption({ label: 'SW2' });
    });
    const members = page.getByRole('list', { name: 'Core stack members' });
    await expect(members.getByRole('listitem')).toHaveText([
      /1SW1 \(this switch\)/u,
      /2SW2Master/u,
    ]);
    await expectAccessible(page);
    await backTo(page, 'Rack 1');
    await expect(elevation).toContainText('Core stack 1/2');
    await expect(elevation).toContainText('Core stack 2/2 · master');

    // S14: a second rack, then the room's racks side by side at one scale.
    await backTo(page, 'Server closet');
    await addViaSection(page, 'Add rack', async (form) => {
      await form.getByLabel('Rack name').fill('Rack 2');
      await form.getByLabel('Height').selectOption('24');
    });
    await page
      .getByRole('group', { name: 'Show racks as' })
      .getByRole('button', { name: 'Side by side' })
      .click();
    const row = page.getByRole('list', { name: 'Racks side by side' });
    await expect(row.getByRole('link', { name: 'Rack 1' })).toBeVisible();
    await expect(row.getByRole('link', { name: 'Rack 2' })).toBeVisible();
    await expect(row.getByRole('list', { name: 'Rack elevation' })).toHaveCount(2);
    await expectAccessible(page);
  });

  test('records a transceiver in an SFP cage and finds it by its serial', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const serial = `XQ${String(Date.now()).slice(-6)}`;
    await signIn(page);
    await createRoom(page, `Optics ${suffix}`);
    await openNewRack(page, 'Rack 1', '12');
    await addRackSwitch(page, 'Core', '24');
    await openRackDevice(page, 'Core');
    const table = await openPortsTable(page);
    await table.getByLabel('Port 24 connector').selectOption('SFP+');
    await table.getByRole('button', { name: 'Add module in port 24' }).click();
    const sheet = page.getByRole('dialog', { name: 'Module in port 24' });
    await sheet.getByLabel('Standard').fill('10GBASE-LR');
    await sheet.getByLabel('Serial').fill(serial);
    await sheet.getByRole('button', { name: 'Keep module' }).click();
    await expect(table.getByRole('button', { name: '10GBASE-LR module in port 24' })).toBeVisible();
    await page.getByRole('button', { name: 'Save ports' }).click();
    await expect(page.getByRole('button', { name: 'Save ports' })).toBeDisabled();
    await expectAccessible(page);

    // Search finds the device by the module's serial.
    const box = await headerSearch(page);
    await box.fill(serial);
    await box.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible();
    await expect(page.getByText(`Port 24 module serial ${serial}`)).toBeVisible();
  });

  test('gauges a UPS over its capacity and lists it as needing attention', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Load ${suffix}`);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('ups');
      await form.getByLabel('Name').fill('UPS 1');
      await form.getByLabel('Outlets').fill('2');
      await form.getByLabel('VA rating').fill('1000');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('server_nas');
      await form.getByLabel('Name').fill('NAS');
      await form.getByLabel('Power draw (W)').fill('750');
    });
    await main.getByRole('link', { name: /UPS 1/u }).click();
    await openPart(page, 'Connections');
    await page.getByRole('button', { name: 'Connect outlet 1' }).click();
    const form = page.getByRole('form', { name: 'Connect' });
    await form.getByLabel('Device on outlet 1').selectOption({ label: 'NAS · Server closet' });
    // The form says what the UPS would carry, and still lets it be plugged in.
    await expect(form.getByRole('status')).toContainText('With it, UPS 1 carries 750 of 600 W');
    await form.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(form).toBeHidden();
    const power = page.getByRole('region', { name: 'Power' });
    await expect(power).toContainText('Load: 750 of 600 W');
    await expect(power).toContainText('Over capacity');
    await expect(power.getByRole('figure', { name: 'Power drawn of its capacity' })).toBeVisible();
    await expectAccessible(page);

    await page.goto('/attention');
    await expect(page.getByRole('main')).toContainText('Power sources over capacity');
    await expect(page.getByRole('main')).toContainText('UPS · 750 of 600 W');
  });

  test('sets the status of several devices at once from the Resources table', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Bulk ${suffix}`);
    for (const name of [`Cam A ${suffix}`, `Cam B ${suffix}`]) {
      await addViaSection(page, 'Add device', async (form) => {
        await form.getByLabel('Type', { exact: true }).selectOption('camera');
        await form.getByLabel('Name').fill(name);
      });
    }
    await page.goto('/resources/devices');
    const table = page.getByRole('table', { name: 'Devices' });
    await table.getByRole('searchbox', { name: 'Filter by name' }).fill(suffix);
    await expect(table.getByRole('checkbox', { name: `Select Cam B ${suffix}` })).toBeVisible();
    // Checking one row brings the bar that offers the rest.
    await table.getByRole('checkbox', { name: `Select Cam B ${suffix}` }).check();
    await page.getByRole('button', { name: 'Select all 2 matching' }).click();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Set…' }).click();
    const sheet = page.getByRole('dialog', { name: 'Set on 2 devices' });
    await sheet.getByLabel('Status').selectOption('spare');
    await sheet.getByRole('button', { name: 'Set on 2 devices' }).click();
    await expect(sheet.getByRole('status')).toHaveText('Set on 2 devices.');
    await expectAccessible(page);
    // The sheet's own Close button, below the result (the header's close is an icon).
    await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(
      table.getByRole('row', { name: new RegExp(`Cam A ${suffix}`, 'u') }),
    ).toContainText('Spare');
  });
});
