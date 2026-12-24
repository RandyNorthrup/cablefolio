// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { expectAccessible } from './ui.ts';

// The home page is a dashboard: the figures across every client as tiles,
// the splits and the capacity as wheels, the last weeks' changes as
// columns, and the clients ranked, above the client table. Every drawing
// carries its numbers as words, and the page passes axe.

test.describe('dashboard', () => {
  test('draws the map up and stays accessible', async ({ page }) => {
    await signIn(page);
    const tiles = page.getByRole('region', { name: 'Across every client' });
    await expect(tiles).toBeVisible();
    await expect(tiles.getByRole('listitem')).toHaveText([
      /Clients$/u,
      /Business$/u,
      /Residential$/u,
      /Rooms$/u,
      /Devices$/u,
      /Cable runs$/u,
      /Links$/u,
      /Photos$/u,
    ]);
    // Every wheel names its split, and the activity chart describes itself.
    for (const name of [
      'Properties by kind',
      'Devices by type',
      'Cable runs by cable type',
      'Switch ports in use',
      'Rack units in use',
    ]) {
      await expect(page.getByRole('figure', { name })).toBeVisible();
    }
    await expect(
      page.getByRole('figure', { name: 'Changes per day over the last 30 days' }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
    // The client list follows (a table, or the empty state on a fresh database).
    await expect(page.getByRole('heading', { name: 'All clients' })).toBeVisible();
    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflows).toBe(false);
    await expectAccessible(page);
  });

  test('the attention page lists what is missing, or says nothing is', async ({ page }) => {
    await signIn(page);
    await page.goto('/attention');
    await expect(page.getByRole('heading', { level: 1, name: 'Needs attention' })).toBeVisible();
    // Either the lists (a fresh database has none) or the all-clear.
    await expect(
      page
        .getByRole('heading', { level: 2 })
        .first()
        .or(page.getByText('Every device, run, and property has its details.')),
    ).toBeVisible();
    await expectAccessible(page);
  });
});
