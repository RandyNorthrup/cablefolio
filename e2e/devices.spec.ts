// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRackSwitch,
  addRoomToProperty,
  addViaSection,
  backTo,
  createRoom,
  expectAccessible,
  followCrumb,
  headerFact,
  openMoreActions,
  openNewRack,
  openPart,
  openPorts,
  rowList,
} from './ui.ts';
import type { Page } from '@playwright/test';

// A device swapped for one with fewer ports keeps the link on a port that
// remains; a spare run in a color of its own sits on the map; the ports
// screen draws the faceplate and opens a link from a free port. A serial
// and a MAC are read off the equipment's label with the camera, which is
// stood in for by a stubbed decoder and a stubbed camera — Chromium's
// headless build has neither.

/** The MAC one label carries, and the shape the device form stores it in. */
const SCANNED_MAC = '00-1A-2B-3C-4D-5E';
const STORED_MAC = '00:1a:2b:3c:4d:5e';
const SCANNED_SERIAL = 'SN-4471-A';

/**
 * A browser that reads `value` out of every camera frame. The stub is
 * installed before the page's own scripts, so the app's feature check sees
 * it exactly as it would see a real one.
 */
async function stubScanner(page: Page, value: string): Promise<void> {
  await page.addInitScript((code: string) => {
    class FakeBarcodeDetector {
      detect() {
        return Promise.resolve([{ rawValue: code, format: 'code_128' }]);
      }
    }
    // Configurable, so a later scan in the same page can read a different label.
    Object.defineProperty(window, 'BarcodeDetector', {
      configurable: true,
      value: FakeBarcodeDetector,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.resolve(new MediaStream()) },
    });
  }, value);
}

test.describe('scanning a label', () => {
  test('reads a serial and a MAC into the device form, only once each is confirmed', async ({
    page,
  }, testInfo) => {
    const clientName = `Scan ${testInfo.project.name}-${String(Date.now())}`;
    await stubScanner(page, SCANNED_SERIAL);
    await signIn(page);
    // Playwright's WebKit build on Windows has no MediaStream at all, so the
    // stubbed camera cannot even hand the sheet a stream there; the sheet
    // then says, rightly, that the camera could not be started. iOS Safari
    // has the API. The journey is covered where the API exists.
    const hasMediaStream = await page.evaluate(() => typeof MediaStream === 'function');
    test.skip(!hasMediaStream, 'this browser build has no MediaStream to stub');
    await createRoom(page, clientName);

    await page.getByRole('button', { name: 'Add device' }).click();
    const form = page.getByRole('form', { name: 'Add device' });
    await form.getByLabel('Type', { exact: true }).selectOption('switch');
    await form.getByLabel('Name').fill('Scanned switch');

    // The camera panel shows what it read, and closing it without
    // confirming leaves the field exactly as it was.
    await expect(form.getByLabel('Serial number', { exact: true })).toHaveValue('');
    await form.getByRole('button', { name: 'Scan serial number' }).click();
    const panel = page.getByRole('dialog', { name: 'Scan serial number' });
    await expect(panel.getByText(SCANNED_SERIAL)).toBeVisible();
    await expectAccessible(page);
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toBeHidden();
    await expect(form.getByLabel('Serial number', { exact: true })).toHaveValue('');

    // Only Use writes it in.
    await form.getByRole('button', { name: 'Scan serial number' }).click();
    await panel.getByRole('button', { name: 'Use' }).click();
    await expect(panel).toBeHidden();
    await expect(form.getByLabel('Serial number', { exact: true })).toHaveValue(SCANNED_SERIAL);

    // A MAC off a label is stored in the one shape the app writes them in.
    await page.evaluate((code: string) => {
      Object.defineProperty(window, 'BarcodeDetector', {
        configurable: true,
        value: class {
          detect() {
            return Promise.resolve([{ rawValue: code, format: 'code_128' }]);
          }
        },
      });
    }, SCANNED_MAC);
    await form.getByRole('button', { name: 'Scan mac address' }).click();
    const macPanel = page.getByRole('dialog', { name: 'Scan mac address' });
    await macPanel.getByRole('button', { name: 'Use' }).click();
    await expect(form.getByLabel('MAC address', { exact: true })).toHaveValue(STORED_MAC);

    await form.getByRole('button', { name: 'Add device' }).click();
    await expect(form).toBeHidden();
    // Both readings are on the device's own page, as they were confirmed.
    const main = page.getByRole('main');
    await main.getByRole('link', { name: /^Scanned switch/u }).click();
    await expect(main).toContainText(SCANNED_SERIAL);
    await expect(main).toContainText(STORED_MAC);
  });

  test('says so, and asks for the value to be typed, where the browser cannot scan', async ({
    page,
  }, testInfo) => {
    const clientName = `No scan ${testInfo.project.name}-${String(Date.now())}`;
    // No stub at all: headless Chromium has no Barcode Detection API.
    await signIn(page);
    await createRoom(page, clientName);
    await page.getByRole('button', { name: 'Add device' }).click();
    const form = page.getByRole('form', { name: 'Add device' });
    // The form's buttons are the sheet's bottom edge: no band under them
    // through which the fields scroll into view.
    const sheet = await page.getByRole('dialog', { name: 'Add device' }).boundingBox();
    const actions = await form
      .getByRole('button', { name: 'Add device' })
      .locator('xpath=ancestor::div[2]')
      .boundingBox();
    expect(sheet).not.toBeNull();
    expect(actions).not.toBeNull();
    if (sheet !== null && actions !== null) {
      expect(Math.abs(sheet.y + sheet.height - (actions.y + actions.height))).toBeLessThan(1);
    }
    await form.getByRole('button', { name: 'Scan serial number' }).click();
    const panel = page.getByRole('dialog', { name: 'Scan serial number' });
    // Not an error, and not a dead end: the value is typed here instead.
    await expect(panel.getByRole('status')).toHaveText(
      'Scanning is not supported on this browser; type the value.',
    );
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Use' })).toBeDisabled();
    await expectAccessible(page);
    // Exact: the typed-value form is named "Type the serial number" too.
    await panel.getByLabel('Serial number', { exact: true }).fill('SN-TYPED-1');
    await panel.getByRole('button', { name: 'Use' }).click();
    await expect(panel).toHaveCount(0);
    await expect(form.getByLabel('Serial number', { exact: true })).toHaveValue('SN-TYPED-1');
  });
});

test.describe('devices that change', () => {
  test('keeps the surviving link on a swap, draws the faceplate, and shows a spare run', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Swap ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);

    // Closet: a 24-port switch in a rack, and an access point in the room
    await openNewRack(page, 'Rack 1', '12');
    await addRackSwitch(page, 'Core', '24');
    await backTo(page, 'Server closet');
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Front');
    });

    // The faceplate on the switch's ports screen: link port 2 from its square
    await main.getByRole('link', { name: /Rack 1/u }).click();
    await rowList(page, 'Mounted devices').getByRole('link', { name: /Core/u }).click();
    await openPorts(page);
    const plate = page.getByRole('group', { name: 'Core faceplate' });
    await expect(plate).toBeVisible();
    await plate.getByRole('button', { name: /^Port 2: free/u }).click();
    const form = page.getByRole('form', { name: 'Link' });
    await form
      .getByLabel('Link to')
      .selectOption({ label: 'AP Front · Server closet · Ethernet cable' });
    await form.getByLabel('Termination').selectOption('rj45');
    await form.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(form).toBeHidden();
    // Both ends reach an active device, so the port reads "complete" and its
    // square names the far end (the port state's word).
    const linked = plate.getByRole('button', { name: /^Port 2: complete/u });
    await expect(linked).toBeVisible();
    await expect(linked).toHaveAccessibleName(/AP Front/u);
    await expectAccessible(page);

    // Swap the switch for an 8-port one: the link on port 2 stays
    await followCrumb(page, 'Core');
    await openMoreActions(page);
    await page.getByRole('button', { name: 'Swap device' }).click();
    const swap = page.getByRole('form', { name: 'Swap device' });
    await expect(swap.getByLabel('Make')).toHaveValue('');
    await swap.getByLabel('Make').fill('UniFi');
    await swap.getByLabel('Port count', { exact: true }).selectOption('8');
    await swap.getByRole('button', { name: 'Swap device' }).click();
    await expect(swap).toBeHidden();
    // The swap ends on what was kept, with the replacement's label to print.
    const saved = page.getByRole('dialog', { name: 'Replacement saved' });
    await expect(saved.getByRole('region', { name: 'Replacement label' })).toBeVisible();
    await expectAccessible(page);
    await saved.getByRole('button', { name: 'Done' }).click();
    await expect(saved).toBeHidden();
    await expect(headerFact(page, 'Ports in use')).toHaveText('1 of 8');
    await openPart(page, 'Connections');
    await expect(page.getByRole('list', { name: 'Links' })).toContainText('AP Front');
    await openPart(page, 'Overview');

    // Its lifecycle: a spare with a warranty ending soon wears a chip and lands
    // on the dashboard's "Needs attention" list; installed, it wears none.
    await expect(main.getByRole('heading', { level: 1 })).not.toContainText('Installed');
    await page.getByRole('button', { name: 'Edit switch' }).click();
    const edit = page.getByRole('form', { name: 'Save device' });
    await edit.getByLabel('Status').selectOption('spare');
    await edit.getByLabel('Warranty ends').fill('2026-10-01');
    await edit.getByLabel('Supplier').fill('Ingram Micro');
    await edit.getByRole('button', { name: 'Save device' }).click();
    await expect(edit).toBeHidden();
    await expect(main.getByText('Spare', { exact: true })).toBeVisible();
    await expect(main.getByText('Ingram Micro')).toBeVisible();
    const itemUrl = page.url();
    await page.goto('/');
    await expect(
      page.getByRole('link', { name: /warrant(?:y|ies) ending within 90 days or ended/u }),
    ).toBeVisible();
    await page.goto(itemUrl);
    await expect(headerFact(page, 'Ports in use')).toHaveText('1 of 8');

    // A spare run in red, from the closet to a second room, sits on the map in its own row
    await addRoomToProperty(page, 'Office');
    await main.getByRole('link', { name: 'Office' }).click();
    await addViaSection(page, 'Add cable run', async (form) => {
      await form.getByLabel('Label').fill('D-SPARE');
      await form.getByLabel('Status').selectOption('spare');
      await form.getByLabel('Color on the map').selectOption('red');
      await form.getByLabel('Comes from').selectOption({ label: 'Room: Server closet' });
    });
    await followCrumb(page, clientName);
    await page.getByRole('link', { name: 'Topology map' }).click();
    const map = page.getByRole('group', { name: /^Topology of Swap / });
    await expect(map.getByRole('link', { name: 'Spare run D-SPARE' })).toBeVisible();
    await expect(page.getByText(/1 spare run/u)).toBeVisible();
    // The run-state filter lives in the "Runs" menu of the filter bar.
    await page.getByRole('button', { name: /^Runs/u }).click();
    await page.getByRole('checkbox', { name: 'Active' }).check();
    await expect(map.getByRole('link', { name: 'Spare run D-SPARE' })).toHaveCount(0);
  });
});
