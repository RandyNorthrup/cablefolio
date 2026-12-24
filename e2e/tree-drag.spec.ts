// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addRoomToProperty, addViaSection, createRoom } from './ui.ts';

// Dragging an item in the desktop sidebar tree onto another room: the drop
// asks first, then the item shows under its new room. Phones have no
// sidebar; there the item page's Move form does the same job.

test.describe('tree drag-and-drop', () => {
  test('drags a device from one room to another after a confirmation', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'the tree sidebar only exists on wide screens');
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Drag ${suffix}`);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Lobby');
    });
    await addRoomToProperty(page, 'Reception');

    const tree = page.getByRole('tree');
    const source = tree.getByRole('treeitem', { name: /AP Lobby/u });
    const target = tree.getByRole('treeitem', { name: /Reception/u });
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    if (from === null || to === null) {
      throw new Error('tree rows have no box');
    }
    // A slow pointer path: the drag starts after a few pixels, then lands on the room.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 4, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await expect(target.locator('[data-over]')).toHaveCount(1);
    await page.mouse.up();

    const confirmation = page.getByRole('group', { name: 'Confirm moving AP Lobby' });
    await expect(confirmation).toContainText('moves to Room: Reception');
    await expect(confirmation).toContainText('Its links stay as they are.');
    await confirmation.getByRole('button', { name: 'Move' }).click();
    await expect(confirmation).toBeHidden();

    // The tree now lists the access point under Reception
    await tree
      .getByRole('treeitem', { name: /Reception/u })
      .getByRole('link')
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Reception' })).toBeVisible();
    await expect(main.getByRole('link', { name: /AP Lobby/u })).toBeVisible();
  });
});
