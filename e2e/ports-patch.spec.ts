// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addPatchPanel,
  addRackSwitch,
  createRoom,
  DRAG_SKIP_REASON,
  dragElement,
  expectAccessible,
  openNewRack,
  openPorts,
  openRackDevice,
  phoneOrWebkit,
} from './ui.ts';

// Patch by dragging one port onto another: on the ports faceplate a device
// within reach is drawn as a drop target, and dragging a port onto one of its
// ports makes the link the Link form would. Pointer drag is reliable on desktop
// Chromium only, so phone-width and WebKit skip with a note; the drag logic and
// the phones are covered by the component tests and the pure helper.

test.describe('patch by dragging port to port', () => {
  test('drags a switch port onto a panel port to make the link', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(phoneOrWebkit(page, browserName), DRAG_SKIP_REASON);
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Patch ${suffix}`);
    await openNewRack(page, 'Rack Q', '12');
    // A switch and a panel in the same rack: each is within a patch cord's reach
    // of the other, so each is a drop target on the other's ports screen.
    await addRackSwitch(page, 'Core', '24');
    await addPatchPanel(page, 'Panel', '24');

    // Open the switch's ports screen from its page.
    await openRackDevice(page, 'Core');
    await openPorts(page);

    // The switch's own faceplate, plus the panel drawn beneath as a drop target.
    const switchPlate = page.getByRole('group', { name: 'Core faceplate' });
    const panelPlate = page.getByRole('group', { name: 'Panel faceplate' });
    await expect(panelPlate).toBeVisible();

    // Drag switch port 2 onto panel port 1: the link is made through the same
    // create path the Link form uses, and port 2 stops reading as free.
    await dragElement(
      page,
      switchPlate.getByRole('button', { name: /^Port 2: free/u }),
      panelPlate.getByRole('button', { name: /^Port 1: free/u }),
    );
    await expect(switchPlate.getByRole('button', { name: /^Port 2: free/u })).toHaveCount(0);
    await expect(
      switchPlate.getByRole('button', { name: /^Port 2: (incomplete|complete|linked)/u }),
    ).toBeVisible();
    await expectAccessible(page);
  });
});
