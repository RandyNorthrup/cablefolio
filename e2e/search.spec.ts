// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, headerSearch } from './ui.ts';

// Search from the header box: what matched and where it sits, each result
// opening the node it names.

test.describe('search', () => {
  test('finds nodes from the header box, shows what matched, and opens one', async ({ page }) => {
    await signIn(page);
    const clientName = `Lighthouse Dental ${String(Date.now())}`;
    await createRoom(page, clientName);

    const box = await headerSearch(page);
    await box.fill('springfield');
    await box.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible();
    await expect(page.getByText(/results? for “springfield”/u)).toBeVisible();
    const properties = page.getByRole('region', { name: 'Properties' });
    await expect(properties.getByText('City Springfield').first()).toBeVisible();
    await expectAccessible(page);

    // The page's own form narrows to this run's client; the path is not searched
    const form = page.getByRole('search', { name: 'Search everything' });
    await form.getByLabel(/Names, addresses/u).fill(clientName);
    await form.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByText(`1 result for “${clientName}”.`)).toBeVisible();
    await page
      .getByRole('region', { name: 'Clients' })
      .getByRole('link', { name: clientName })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();

    // Under two characters the page asks for more instead of searching
    await page.goto('/search?q=x');
    await expect(page.getByText('Type at least 2 characters and press Search.')).toBeVisible();
  });
});
