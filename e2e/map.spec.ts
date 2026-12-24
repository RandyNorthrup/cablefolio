// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, rowList, rowsIn } from './ui.ts';

// The map of every property: reached from the header, it lists every
// property with its client and whether it was placed. The dev server may or
// may not hold a Mapbox token (CI never does; a workstation's .dev.vars may):
// without one the page says the picture is off and directions go from the
// address text; with one the property is placed as it is saved and
// directions go from its point. The list is the same either way, and the
// journey asserts what holds in both.

test.describe('property map', () => {
  test('the header leads to the map, which lists every property by client', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'the map is checked on the desktop project');
    const clientName = `Map ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await page.getByRole('banner').getByRole('link', { name: 'Property map' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Property map' })).toBeVisible();
    const list = rowList(page, 'Properties');
    await expect(list).toBeVisible();
    await page
      .getByRole('combobox', { name: 'Client', exact: true })
      .selectOption({ label: clientName });
    const row = rowsIn(list);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Clinic');
    await expect(row).toContainText(clientName);
    await expect(row).toContainText('Springfield');
    // Directions to the address as typed, or to the point it geocoded to.
    await expect(row.getByRole('link', { name: 'Google Maps' })).toHaveAttribute(
      'href',
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=(?:Springfield|-?\d+\.\d+%2C-?\d+\.\d+)/u,
    );
    await expect(page.getByText(/address lookup is not set up|placed/u).first()).toBeVisible();
    await expectAccessible(page);
    await row.getByRole('link', { name: 'Clinic' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
  });
});
