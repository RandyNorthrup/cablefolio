// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRackSwitch,
  addViaSection,
  createRoom,
  DRAG_SKIP_REASON,
  dragElement,
  expectAccessible,
  followCrumb,
  headerFact,
  nudgeUntilOver,
  openMoreActions,
  openNewRack,
  phoneOrWebkit,
  rowList,
  rowsIn,
} from './ui.ts';
import type { Locator } from '@playwright/test';

// The rack as an elevation: heights chosen from lists, blocks drawn at
// their size, a shelf that holds a device, keyboard reordering, a move
// into the shelf, and a copy of the whole rack.

/**
 * The device blocks drawn on an elevation. The list also carries the reserved
 * bands and the "Add a device here" free space, which are places rather than
 * devices, so a count of the mounted devices takes the items that name a node.
 */
function blocksIn(elevation: Locator): Locator {
  return elevation.getByRole('listitem').and(elevation.locator('[data-node-id]'));
}

test.describe('rack layout', () => {
  test('mounts devices by height, fills a shelf, reorders, and duplicates the rack', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Rack ${suffix}`);

    await openNewRack(page, 'Rack 1', '12');
    await expect(headerFact(page, 'Height')).toHaveText('12U');

    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core');
      await form.getByLabel('Height (U)').selectOption('2');
      await form.getByLabel('Port count', { exact: true }).selectOption('24');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('shelf');
      await form.getByLabel('Name').fill('Shelf 1');
      await form.getByLabel('Height (U)').selectOption('1');
    });
    const elevation = page.getByRole('list', { name: 'Rack elevation' });
    await expect(blocksIn(elevation)).toHaveCount(2);
    await expect(page.getByLabel('Core, 2U')).toBeVisible();
    // The switch is drawn as an SVG faceplate; with no link its first port is free.
    const coreFace = page.getByRole('img', { name: 'Core ports' });
    await expect(coreFace).toBeVisible();
    await expect(coreFace.locator('[data-port="1"]')).toHaveAttribute('data-state', 'none');
    await expect(page.getByRole('list', { name: 'Port state key' })).toBeVisible();
    // The blocks are numbered from the rack's height down, and the rest is free.
    await expect(page.getByLabel('Core, 2U, U12–11')).toBeVisible();
    await expect(page.getByLabel('Shelf 1, 1U, U10')).toBeVisible();
    await expect(page.getByText(/3 of 12U in use; 9U free at the bottom/u)).toBeVisible();
    await expectAccessible(page);

    // Reorder from the keyboard: the shelf goes above the switch
    const handle = page.getByRole('button', { name: 'Drag Shelf 1' });
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await nudgeUntilOver(page, 'ArrowUp', page.getByLabel('Core, 2U'));
    await page.keyboard.press('Space');
    const contents = rowList(page, 'Mounted devices');
    await expect(rowsIn(contents)).toHaveText([/Shelf 1/u, /Core/u]);
    // The U numbers follow the new order: the shelf takes the top unit.
    await expect(page.getByLabel('Shelf 1, 1U, U12')).toBeVisible();
    await expect(page.getByLabel('Core, 2U, U11–10')).toBeVisible();

    // A device inside the shelf, added from the shelf's page
    await contents.getByRole('link', { name: /Shelf 1/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Shelf 1' })).toBeVisible();
    await expect(main.getByText('Rack position').locator('xpath=following-sibling::dd')).toHaveText(
      'U12',
    );
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('nvr');
      await form.getByLabel('Name').fill('NVR');
      await expect(form.getByLabel('Height (U)')).toHaveCount(0);
    });
    await expect(page.getByRole('list', { name: 'Contents' })).toContainText('NVR');
    await followCrumb(page, 'Rack 1');
    await expect(page.getByRole('list', { name: 'Inside Shelf 1' })).toContainText('NVR');

    // The switch moves into the shelf too, then the rack is copied whole
    await contents.getByRole('link', { name: /Core/u }).click();
    await page.getByRole('button', { name: 'Move device' }).click();
    await page.getByLabel('Move to').selectOption({ label: 'Shelf: Shelf 1 (Rack 1)' });
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    // The new path, not the old one: the switch now sits in the shelf.
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Shelf 1');
    await followCrumb(page, 'Rack 1');
    await expect(page.getByRole('list', { name: 'Inside Shelf 1' })).toContainText('Core');
    await openMoreActions(page);
    await page.getByRole('button', { name: 'Duplicate Rack 1' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rack 1 (copy)' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Inside Shelf 2' })).toContainText('NVR (copy)');
  });

  test('mounts a device at a half unit and labels it by the whole U it sits in', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Half-U ${suffix}`);

    await openNewRack(page, 'Rack HU', '12');
    // A half-U shelf on top, then a 1.5U switch below it, both on half steps.
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('shelf');
      await form.getByLabel('Name').fill('Half shelf');
      await form.getByLabel('Height (U)').selectOption('0.5');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core HU');
      await form.getByLabel('Height (U)').selectOption('1.5');
      await form.getByLabel('Port count', { exact: true }).selectOption('24');
    });
    // The 0.5U shelf sits in the top half of U12; the 1.5U switch below spans
    // the bottom half of U12 through the top half of U11. The scale is whole U.
    await expect(page.getByLabel('Half shelf, 0.5U, U12')).toBeVisible();
    await expect(page.getByLabel('Core HU, 1.5U, U12–11')).toBeVisible();
    await expect(page.getByText(/2 of 12U in use/u)).toBeVisible();
    await expectAccessible(page);
  });

  test('drops a device from the palette into the rack', async ({ page, browserName }, testInfo) => {
    test.skip(phoneOrWebkit(page, browserName), DRAG_SKIP_REASON);
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Palette ${suffix}`);
    await openNewRack(page, 'Rack P', '12');
    // One device so the elevation, and its device palette, are drawn.
    await addRackSwitch(page, 'Core', '24');
    const elevation = page.getByRole('list', { name: 'Rack elevation' });
    await expect(blocksIn(elevation)).toHaveCount(1);

    // Drag the UPS chip from the palette onto the switch block; it mounts there.
    const palette = page.getByRole('toolbar', { name: 'Device palette' });
    await dragElement(page, palette.getByRole('button', { name: 'Add UPS' }), elevation);
    // A new device of that type is created, named for its type, and mounted.
    const contents = rowList(page, 'Mounted devices');
    await expect(contents.getByText('UPS 1')).toBeVisible();
    await expect(blocksIn(elevation)).toHaveCount(2);
    await expectAccessible(page);
  });
});
