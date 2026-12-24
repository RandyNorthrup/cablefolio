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
  openHistory,
  openNewRack,
  openPart,
  openPorts,
  rowList,
} from './ui.ts';

// The VLAN and subnet table of a property: a row added on the property page
// is offered on every switch port of that property and names the tag once a
// port carries it, while a tag the table has never heard of is still saved.

test.describe('VLANs and subnets', () => {
  test('records a VLAN, then sees it suggested and named on a switch port', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Vlan ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);
    await openNewRack(page, 'Rack 1', '12');
    await addRackSwitch(page, 'Core', '8');

    // The property starts with no table; a row goes in through the section.
    await backTo(page, 'Clinic');
    await openPart(page, 'Network');
    const section = page.getByRole('region', { name: 'VLANs and subnets' });
    await expect(section).toContainText('No VLANs yet');
    await addViaSection(page, 'Add VLAN', async (form) => {
      await form.getByLabel('Tag', { exact: true }).fill('20');
      await form.getByLabel('Name', { exact: true }).fill('Cameras');
      await form.getByLabel('Subnet', { exact: true }).fill('10.0.20.0/24');
      await form.getByLabel('Gateway', { exact: true }).fill('10.0.20.1');
      await form.getByLabel('Purpose').fill('Door cameras and the NVR');
    });
    const table = section.getByRole('table', { name: 'VLANs' });
    await expect(table).toContainText('Cameras');
    await expect(table).toContainText('10.0.20.0/24');
    await expect(table).toContainText('Door cameras and the NVR');
    await expectAccessible(page);

    // A shape the table will not store is refused with the reason, in place.
    await page.getByRole('button', { name: 'Add VLAN' }).click();
    const rejected = page.getByRole('form', { name: 'Add VLAN' });
    await rejected.getByLabel('Tag', { exact: true }).fill('30');
    await rejected.getByLabel('Name', { exact: true }).fill('Guest');
    await rejected.getByLabel('Subnet', { exact: true }).fill('10.0.30.0');
    await rejected.getByRole('button', { name: 'Add VLAN' }).click();
    await expect(rejected).toContainText('A subnet is an address and a prefix');
    await rejected.getByRole('button', { name: 'Cancel' }).click();
    await expect(rejected).toBeHidden();

    // The switch's ports screen offers the property's tags and names the one it knows.
    await openPart(page, 'Devices');
    await rowList(main, 'Devices').getByRole('link', { name: /Core/u }).click();
    await openPorts(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Core ports' })).toBeVisible();
    // The faceplate leads; the editable port table is behind the "Edit ports"
    // toggle.
    await page.getByRole('button', { name: 'Edit ports' }).click();
    const cell = page.getByLabel('Port 1 VLAN');
    await expect(cell).toHaveAttribute('list', /\S/u);
    const options = page.locator('datalist option');
    await expect(options).toHaveCount(1);
    await expect(options).toHaveAttribute('value', '20');
    await expect(options).toHaveAttribute('label', '20 · Cameras');
    await cell.fill('20');
    await expect(page.getByRole('table', { name: 'Port map' })).toContainText('Cameras');

    // Set a VLAN across a range of ports in one action. The first/ last
    // steppers pick the range; only the checked field is applied. It is folded
    // until it is wanted: most edits are of one port.
    await page.getByText('Edit a range of ports').click();
    await page.getByLabel('First port', { exact: true }).fill('3');
    await page.getByLabel('Last port', { exact: true }).fill('4');
    await page.getByLabel('Set VLAN').check();
    await page.getByLabel('VLAN', { exact: true }).fill('20');
    await page.getByRole('button', { name: 'Apply to ports 3–4' }).click();
    await expect(page.getByLabel('Port 3 VLAN')).toHaveValue('20');
    await expect(page.getByLabel('Port 4 VLAN')).toHaveValue('20');

    // A tag the table does not list is still recorded, without a name.
    await page.getByLabel('Port 2 VLAN').fill('999');
    await page.getByRole('button', { name: 'Save ports' }).click();
    await expect(page.getByRole('button', { name: 'Save ports' })).toBeDisabled();
    await page.reload();
    // A reload starts back on the faceplate; reopen the port table.
    await page.getByRole('button', { name: 'Edit ports' }).click();
    await expect(page.getByLabel('Port 1 VLAN')).toHaveValue('20');
    await expect(page.getByLabel('Port 2 VLAN')).toHaveValue('999');
    const plate = page.getByRole('group', { name: 'Core faceplate' });
    await expect(
      plate.getByRole('button', { name: /^Port 1: free, VLAN 20 · Cameras/u }),
    ).toBeVisible();
    await expect(plate.getByRole('button', { name: /^Port 2: free, VLAN 999/u })).toBeVisible();
    await expectAccessible(page);

    // The property's history keeps the row that was added.
    await backTo(page, 'Clinic');
    const history = await openHistory(page);
    await expect(history).toContainText('added a VLAN to this property · 20 · Cameras');
  });
});
