// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addViaSection,
  createRoom,
  expectAccessible,
  followCrumb,
  openClient,
  openMoreActions,
  openPart,
  rowList,
  rowsIn,
} from './ui.ts';

// Journeys 1 and 2 of the brief on every device project: build a site from
// the client list down to a cable run, reach a device from it, edit,
// reorder, move, and delete with cascade counts. Names carry the project and
// a timestamp because every project shares one local database.

test.describe('mapping a site', () => {
  test('from an empty client to a documented rack, drop, and device', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `E2E ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');

    // Client → property → room through the shared helper (axe runs on each page)
    await createRoom(page, clientName);

    // Rack with a patch panel and a shelf
    await addViaSection(page, 'Add rack', async (form) => {
      await form.getByLabel('Rack name').fill('Rack 1');
      await form.getByLabel('Height').selectOption('12');
    });
    await main.getByRole('link', { name: /Rack 1/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rack 1' })).toBeVisible();
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('patch_panel');
      await form.getByLabel('Name').fill('Panel A');
      await form.getByLabel('Port count', { exact: true }).fill('24');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('shelf');
      await form.getByLabel('Name').fill('Shelf');
    });
    const contents = rowList(page, 'Mounted devices');
    await expect(rowsIn(contents)).toHaveText([/Panel A/u, /Shelf/u]);
    await page.getByRole('button', { name: 'Move Shelf up' }).click();
    await expect(rowsIn(contents)).toHaveText([/Shelf/u, /Panel A/u]);
    await expectAccessible(page);

    // A wireless network on the client, so the access point has one to
    // broadcast. The SSIDs an access point carries are picked from the client's
    // own WLAN table rather than typed, so the network is recorded once and
    // every AP that broadcasts it points at that row.
    await followCrumb(page, clientName);
    await openPart(page, 'Network');
    await addViaSection(page, 'Add WLAN', async (form) => {
      await form.getByLabel('SSID').fill('ClinicWiFi');
    });
    await expect(main.getByRole('table', { name: 'WLANs' })).toContainText('ClinicWiFi');

    // Back to the room: an access point and a drop linked to the panel
    await openPart(page, 'Overview');
    await main.getByRole('link', { name: /Clinic/u }).click();
    await main.getByRole('link', { name: 'Server closet' }).click();
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Lobby');
      await form.getByLabel('ClinicWiFi').check();
      await form.getByLabel('IP address').fill('10.0.0.20');
    });
    await addViaSection(page, 'Add cable run', async (form) => {
      await form.getByLabel('Label').fill('D-01');
      await form.getByLabel('Length', { exact: true }).fill('75');
      await form.getByLabel('Comes from').selectOption({ label: 'Device: Panel A (Rack 1)' });
    });
    await expect(rowList(page, 'Cable runs').getByRole('link')).toHaveText(/D-01/u);

    // From the client list to the device: client → property → its devices → the device
    await page.goto('/');
    await openClient(page, clientName);
    await main.getByRole('link', { name: /Clinic/u }).click();
    await openPart(page, 'Devices');
    await rowList(main, 'Devices')
      .getByRole('link', { name: /AP Lobby/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'AP Lobby' })).toBeVisible();
    await expect(page.getByText('10.0.0.20')).toBeVisible();
    await expect(page.getByText('ClinicWiFi')).toBeVisible();
    await expectAccessible(page);

    // Edit, then move the device into the rack
    await page.getByRole('button', { name: 'Edit access point' }).click();
    await page.getByRole('form', { name: 'Save device' }).getByLabel('Name').fill('AP Lobby 2');
    await page.getByRole('button', { name: 'Save device' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'AP Lobby 2' })).toBeVisible();
    await page.getByRole('button', { name: 'Move device' }).click();
    await page.getByLabel('Move to').selectOption({ label: 'Rack: Rack 1 (Server closet)' });
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Rack 1');

    // The drop knows where it comes from
    await followCrumb(page, 'Server closet');
    await rowList(main, 'Cable runs').getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1, name: 'D-01' })).toBeVisible();
    await expect(main.getByText('Panel A')).toBeVisible();

    // Delete the client with cascade counts
    await followCrumb(page, clientName);
    await openMoreActions(page);
    await page.getByRole('button', { name: `Delete ${clientName}` }).click();
    await expect(
      page.getByText(/1 property, 1 room, 1 rack, 3 devices, 1 cable run/u),
    ).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    // The table draws a page at a time, so ask it for this client by name: the
    // filter searches every client, and a deleted one is in none.
    await main.getByRole('searchbox', { name: 'Find a client' }).fill(clientName);
    await expect(
      main.getByRole('table', { name: 'Clients' }).getByRole('link', { name: clientName }),
    ).toHaveCount(0);
    await expect(main.getByText('No clients match these filters.')).toBeVisible();
  });

  test('the button that brings the sidebar back stands clear of the page', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'the tree sidebar only exists on wide screens');
    await signIn(page);
    await page.getByRole('button', { name: 'Hide the sidebar' }).click();
    const button = await page.getByRole('button', { name: 'Show the sidebar' }).boundingBox();
    const title = await page.getByRole('heading', { level: 1, name: 'Clients' }).boundingBox();
    expect(button).not.toBeNull();
    expect(title?.x ?? 0).toBeGreaterThan((button?.x ?? 0) + (button?.width ?? 0));
  });

  test('the desktop sidebar tree is keyboard operable', async ({ page, isMobile }, testInfo) => {
    test.skip(isMobile, 'the tree sidebar only exists on wide screens');
    const clientName = `Tree ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await addViaSection(page, 'Add client', async (form) => {
      await form.getByLabel('Client name').fill(clientName);
    });
    await openClient(page, clientName);
    await addViaSection(page, 'Add property', async (form) => {
      await form.getByLabel('Property name').fill('Depot');
    });
    await main.getByRole('link', { name: /Depot/u }).click();
    await addViaSection(page, 'Add room', async (form) => {
      await form.getByLabel('Room name').fill('Office');
    });

    const tree = page.getByRole('tree');
    await expect(tree).toBeVisible();
    // The form closes as soon as the room is saved; the tree fills in as the
    // refetch lands, so wait for the new room before walking to it.
    await expect(tree.getByRole('treeitem', { name: /Office/u })).toBeVisible();
    const property = tree.getByRole('treeitem', { name: /Depot/u });
    await property.focus();
    await page.keyboard.press('ArrowDown');
    await expect(tree.getByRole('treeitem', { name: /Office/u })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Office' })).toBeVisible();
    await expect(tree.getByRole('treeitem', { name: /Office/u })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectAccessible(page);

    await followCrumb(page, clientName);
    await openMoreActions(page);
    await page.getByRole('button', { name: `Delete ${clientName}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
  });
});
