// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addViaSection,
  createRoom,
  expectAccessible,
  followCrumb,
  mapPeek,
  openPart,
} from './ui.ts';

// The topology map: reached from the client page, drawn from the client's
// devices and links, narrowed to a property, saved as SVG and as PNG.

test.describe('topology map', () => {
  test('draws the client, narrows to a property, and downloads SVG and PNG', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Topo ${suffix}`;
    await signIn(page);
    await createRoom(page, clientName);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Front');
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('router');
      await form.getByLabel('Name').fill('Gateway');
      await form.getByLabel('Has Wi-Fi').check();
    });
    // A mesh link so the map has an edge to draw
    await page
      .getByRole('main')
      .getByRole('link', { name: /AP Front/u })
      .click();
    await openPart(page, 'Connections');
    await page.getByRole('button', { name: 'Add link' }).click();
    const form = page.getByRole('form', { name: 'Link' });
    await form
      .getByLabel('Link to')
      .selectOption({ label: 'Gateway · Server closet · Mesh (wireless)' });
    await form.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(form).toBeHidden();

    await followCrumb(page, clientName);
    // A second property, since the map offers a choice of one only when there is one to make.
    await addViaSection(page, 'Add property', async (property) => {
      await property.getByLabel('Property name').fill('Annex');
    });
    await page.getByRole('link', { name: 'Topology map' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Topology map' })).toBeVisible();
    const map = page.getByRole('group', { name: /^Topology of Topo / });
    await expect(map).toBeVisible();
    await expect(page.getByText(/2 devices, 1 link/u)).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Show').selectOption({ label: 'Clinic' });
    await expect(page.getByRole('group', { name: /· Clinic/u })).toBeVisible();

    // A link filter kept as a named view, reachable again by its address
    await page.getByRole('button', { name: /^Links/u }).click();
    await page.getByRole('checkbox', { name: 'Ethernet cable' }).check();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/1 link is left out by the filters/u)).toBeVisible();
    const views = page.getByRole('group', { name: 'Saved views' });
    await page.getByRole('button', { name: 'Saved views' }).click();
    await views.getByLabel('Name this view').fill('Wired only');
    await views.getByRole('button', { name: 'Save', exact: true }).click();
    // The button wears the name of the view on the map.
    const viewButton = page.getByRole('button', { name: 'Wired only', exact: true }).first();
    await expect(viewButton).toBeVisible();
    await expect(page).toHaveURL(/\?view=/u);
    await page.reload();
    await expect(viewButton).toBeVisible();
    await page.getByRole('button', { name: /^Links/u }).click();
    await expect(page.getByRole('checkbox', { name: 'Ethernet cable' })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Show').locator('option:checked')).toHaveText('Clinic');
    await expectAccessible(page);
    await viewButton.click();
    await views.getByRole('button', { name: 'Remove Wired only' }).click();
    await page
      .getByRole('form', { name: 'Delete view' })
      .getByRole('button', { name: 'Delete view' })
      .click();
    await expect(page.getByRole('button', { name: 'Saved views' })).toBeVisible();

    const svgDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await page.getByRole('button', { name: 'SVG drawing' }).click();
    const svgFile = await svgDownload;
    expect(svgFile.suggestedFilename()).toMatch(/\.svg$/u);
    const pngDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await page.getByRole('button', { name: 'PNG picture' }).click();
    const pngFile = await pngDownload;
    expect(pngFile.suggestedFilename()).toMatch(/\.png$/u);

    // A device on the map peeks on hover and opens its panel on a click; the panel leads to its page
    const node = page
      .getByRole('group', { name: /^Topology of Topo / })
      .getByRole('link', { name: 'AP Front' });
    await node.hover();
    await expect(page.getByRole('tooltip')).toContainText('Access point');
    await node.click();
    // The node's facts open beside the map on a desktop and as a sheet on a
    // phone; either way the panel names the device and leads to its page.
    const peek = mapPeek(page, 'AP Front');
    await expect(peek).toBeVisible();
    await expect(peek).toContainText('AP Front');
    await peek.getByRole('link', { name: 'Open device' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'AP Front' })).toBeVisible();
  });
});
