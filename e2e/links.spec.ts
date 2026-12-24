// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRunFromPanel,
  addViaSection,
  backTo,
  closetPanelAndRoomAp,
  createRoom,
  expectAccessible,
  followCrumb,
  headerFact,
  linkApToPanel,
  openPart,
  openPorts,
  rowList,
} from './ui.ts';

// Linking devices: the dropdowns offer only what the rules allow, a patch
// panel's ports are managed on their own screen (every port shown until a
// filter is chosen), and both ends of a link show it.

const HEADER_ROWS = 1;
const PANEL_PORTS = 24;

test.describe('linking devices', () => {
  test('a patch panel port to the access point in its room, seen from both ends', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Links ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);

    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Front');
    });
    await addViaSection(page, 'Add rack', async (form) => {
      await form.getByLabel('Rack name').fill('Rack 1');
    });
    await main.getByRole('link', { name: /Rack 1/u }).click();
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('patch_panel');
      await form.getByLabel('Name').fill('Panel A');
      // The usual sizes are one tap; the stepper is there for odd panels.
      await form.getByRole('button', { name: String(PANEL_PORTS), exact: true }).click();
      await expect(form.getByLabel('Port count', { exact: true })).toHaveValue(String(PANEL_PORTS));
    });
    // The rack page shows the panel twice (elevation and list); take the list's link.
    await rowList(page, 'Mounted devices')
      .getByRole('link', { name: /Panel A/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Panel A' })).toBeVisible();
    await expect(headerFact(page, 'Ports in use')).toHaveText(`0 of ${String(PANEL_PORTS)}`);
    await openPorts(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Panel A ports' })).toBeVisible();
    // The faceplate leads; the editable port table is behind the "Edit ports"
    // toggle.
    await page.getByRole('button', { name: 'Edit ports' }).click();
    const table = page.getByRole('table', { name: 'Port map' });
    await expect(table.getByRole('row')).toHaveCount(PANEL_PORTS + HEADER_ROWS);
    await expectAccessible(page);

    // Link port 1: only the device within reach is offered
    await page.getByRole('button', { name: 'Link port 1', exact: true }).click();
    const form = page.getByRole('form', { name: 'Link' });
    const linkTo = form.getByLabel('Link to');
    await expect(linkTo.locator('option')).toHaveText([
      'Choose a device',
      'AP Front · Server closet · Ethernet cable',
    ]);
    await linkTo.selectOption({ label: 'AP Front · Server closet · Ethernet cable' });
    await form.getByLabel('Termination').selectOption('keystone');
    await form.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(form).toBeHidden();
    await expect(table.getByRole('row').nth(1)).toContainText('AP Front');
    // The line under the title counts the ports in use, and the free ones.
    await expect(
      page.getByText(`1 of ${String(PANEL_PORTS)} ports in use · ${String(PANEL_PORTS - 1)} free`),
    ).toBeVisible();

    // Label the port and save; narrow the list only when asked to
    await page.getByLabel('Port 1 label', { exact: true }).fill('Front AP');
    await page.getByRole('button', { name: 'Save ports' }).click();
    await expect(page.getByRole('button', { name: 'Save ports' })).toBeDisabled();
    await page.getByRole('button', { name: 'In use' }).click();
    await expect(table.getByRole('row')).toHaveCount(1 + HEADER_ROWS);
    await expect(page.getByLabel('Port 1 label', { exact: true })).toHaveValue('Front AP');

    // The other end shows the same link and can undo it
    await followCrumb(page, 'Server closet');
    await main.getByRole('link', { name: /AP Front/u }).click();
    await openPart(page, 'Connections');
    await expect(page.getByRole('list', { name: 'Links' })).toContainText(
      'Panel A port 1 · Keystone · Server closet · Rack 1',
    );
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Unlink Panel A' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Unlink', exact: true }).click();
    await expect(page.getByText('No links yet')).toBeVisible();
  });

  test('a LAG on a switch, and a phone hung off its port', async ({ page }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Groups ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);

    // A switch with ports, and a phone in the same room.
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core');
      await form.getByLabel('Port count').selectOption('8');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('phone');
      await form.getByLabel('Name').fill('Reception phone');
    });

    // On the switch: bond ports 1 and 2 into a LAG.
    await main.getByRole('link', { name: /Core/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Core' })).toBeVisible();
    await openPart(page, 'Connections');
    await addViaSection(page, 'Add group', async (form) => {
      await form.getByLabel('Bonded ports').fill('1, 2');
    });
    await expect(page.getByRole('list', { name: 'Link groups' })).toContainText('ports 1, 2');
    await expectAccessible(page);

    // On the phone: hang it off the switch's port 5.
    await followCrumb(page, 'Server closet');
    await main.getByRole('link', { name: /Reception phone/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Reception phone' })).toBeVisible();
    await openPart(page, 'Connections');
    await addViaSection(page, 'Hang off a port', async (form) => {
      await form.getByLabel('Hangs off device').selectOption({ label: 'Core' });
      await form.getByLabel('Port on Core').selectOption('5');
    });
    await expect(page.getByRole('list', { name: 'Hangs off' })).toContainText('port 5');
    await expectAccessible(page);
  });

  test('a link over a run between rooms fills the run’s far end, and a link’s status can change', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await closetPanelAndRoomAp(page, `Via ${suffix}`, 'Office');
    // A run from the panel port into this room, going to no device yet.
    await addRunFromPanel(page, { label: 'D-01', port: '1' });

    // From the AP, link over the run: the landing fixes the panel's port.
    await main.getByRole('link', { name: /AP Front/u }).click();
    const form = await linkApToPanel(page);
    await expect(form).toContainText('D-01 lands on port 1 of Panel A.');
    await form.getByLabel('Termination').selectOption('keystone');
    await form.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(form).toBeHidden();
    const links = page.getByRole('list', { name: 'Links' });
    await expect(links).toContainText('Panel A port 1 · Keystone · via D-01');

    // The run now says where it goes, without anyone editing it.
    await backTo(page, 'Office');
    await rowList(page, 'Cable runs').getByRole('link', { name: /D-01/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'D-01' })).toBeVisible();
    await expect(headerFact(page, 'Goes to')).toHaveText('AP Front');
    await expect(headerFact(page, 'Carries')).toHaveText('AP Front ↔ Panel A port 1');

    // The link's status can change after it is made, and both ends show it.
    await backTo(page, 'Office');
    await main.getByRole('link', { name: /AP Front/u }).click();
    await openPart(page, 'Connections');
    await page.getByRole('button', { name: 'Edit link to Panel A' }).click();
    const sheet = page.getByRole('dialog', { name: 'Edit link' });
    await expect(sheet).toContainText('Cable, color, length, and test come from the run D-01');
    await sheet.getByLabel('Status').selectOption('planned');
    await expectAccessible(page);
    await sheet.getByRole('button', { name: 'Save link' }).click();
    await expect(sheet).toBeHidden();
    await expect(links).toContainText('Planned');
    await links.getByRole('link', { name: 'Panel A' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Panel A' })).toBeVisible();
    await openPart(page, 'Connections');
    await expect(page.getByRole('list', { name: 'Links' })).toContainText(
      'AP Front · Keystone · Planned · via D-01',
    );
  });
});
