// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addAccessPoint,
  addPatchPanel,
  addRackSwitch,
  addRoomToProperty,
  addRunFromPanel,
  backTo,
  createRoom,
  expectAccessible,
  linkApToPanel,
  openNewRack,
  openPortsTable,
  rowList,
} from './ui.ts';

// A run from another room lands at the rear of a panel port, the switch
// patches into its front, and the trace walks the whole path from the
// switch port to the far device. The room page shows how full the rack is.

test.describe('cable tracing', () => {
  test('follows a switch port through the panel and the run to the far device', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Trace ${suffix}`);

    // Closet: a 12U rack with a panel and a switch
    await openNewRack(page, 'Rack 1', '12');
    await addPatchPanel(page, 'Panel A', '24');
    await addRackSwitch(page, 'Core', '24');
    await backTo(page, 'Server closet');
    await expect(rowList(page, 'Racks')).toContainText('2 of 12U');

    // Reception: an access point and a run that lands on panel port 1
    await addRoomToProperty(page, 'Reception');
    await main.getByRole('link', { name: 'Reception' }).click();
    await addAccessPoint(page, 'AP Front');
    await addRunFromPanel(page, { label: 'D-01', port: '1' });

    // The run link: AP to the panel over D-01, which fixes port 1
    await main.getByRole('link', { name: /AP Front/u }).click();
    const linkForm = await linkApToPanel(page);
    await expect(linkForm.getByText('D-01 lands on port 1 of Panel A.')).toBeVisible();
    await linkForm.getByLabel('Termination').selectOption('keystone');
    await linkForm.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(linkForm).toBeHidden();

    // The patch: panel port 1 front to the switch, from the panel's ports screen
    await page.getByRole('list', { name: 'Links' }).getByRole('link', { name: 'Panel A' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Panel A' })).toBeVisible();
    const table = await openPortsTable(page);
    await expect(table.getByRole('row').nth(1)).toContainText('Rear: AP Front via D-01');
    await page.getByRole('button', { name: 'Link port 1', exact: true }).click();
    const patch = page.getByRole('form', { name: 'Link' });
    await patch
      .getByLabel('Link to')
      .selectOption({ label: 'Core · Server closet · Rack 1 · Ethernet cable' });
    await patch.getByLabel('Port on Core').selectOption('1');
    await patch.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(patch).toBeHidden();
    await expect(table.getByRole('row').nth(1)).toContainText('Front: Core port 1');
    await expectAccessible(page);

    // The trace from the panel port: far device, panel, switch
    await page.getByRole('button', { name: 'Trace port 1', exact: true }).click();
    const trace = page.getByRole('list', { name: 'Cable trace' });
    await expect(trace.getByRole('listitem')).toHaveText([
      /AP Front/u,
      /Panel A port 1/u,
      /Core port 1/u,
    ]);
    await expect(trace.getByRole('listitem').first()).toContainText('via D-01');
  });
});
