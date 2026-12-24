// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, backTo, createClient, expectAccessible, openPart } from './ui.ts';

// First run: the template gallery, a whole property from a template, a device
// set into a rack, and the guided path's target from the research — a first
// site documented, with a share link, in under ten minutes. The clock here
// measures the app's part of that path (forms, pages, saves); the minutes a
// person spends reading and typing are not something a test can time, so the
// target is the bound, not a measurement.

const TEN_MINUTES_MS = 10 * 60 * 1000;

test.describe('first run', () => {
  test('makes a first site from a template and shares it inside ten minutes', async ({ page }) => {
    const started = Date.now();
    await signIn(page);
    const clientName = `Template Co ${String(Date.now())}`;
    await createClient(page, clientName);

    // A whole property from the Small office template, from the client's page.
    await page.getByRole('button', { name: 'New from template' }).click();
    const form = page.getByRole('form', { name: 'Create property' });
    await expect(form).toContainText('Reception, Open office, Meeting room, Server closet');
    await form.getByLabel('Property name').fill('Head office');
    await form.getByRole('button', { name: 'Create property' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Head office' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: /Server closet/u })).toBeVisible();
    await openPart(page, 'Work');
    await expect(page.getByRole('region', { name: 'Checklists' })).toContainText('Site survey');
    await expectAccessible(page);
    await openPart(page, 'Overview');

    // The rack holds the set's devices, named and sized; a second set does not fit.
    await main.getByRole('link', { name: /Server closet/u }).click();
    await main
      .getByRole('link', { name: /Rack 1/u })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rack 1' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Rack contents' })).toContainText('UPS-01');
    await page.getByRole('button', { name: 'Add a device set' }).click();
    const set = page.getByRole('form', { name: 'Add the set' });
    await expect(set).toContainText('Takes 7U; the rack has 5U free');
    await set.getByRole('button', { name: 'Home network cabinet' }).click();
    await set.getByRole('button', { name: 'Add the set' }).click();
    await expect(set).toBeHidden();
    await expect(page.getByRole('region', { name: 'Rack contents' })).toContainText('RTR-01');

    // Share it with the client: a share link on the property.
    await backTo(page, 'Head office');
    await openPart(page, 'Reports');
    await addViaSection(page, 'New share link', async (share) => {
      await share.getByLabel('Label').fill('For the client');
    });
    const shown = await main
      .getByRole('group', { name: 'Share link' })
      .getByLabel('Share link value')
      .textContent();
    expect(shown ?? '').toMatch(/\/share\/[\w-]{20,}$/u);
    expect(Date.now() - started).toBeLessThan(TEN_MINUTES_MS);
  });

  test('shows the gallery with every kind of template and the sample client', async ({ page }) => {
    await signIn(page);
    await page.goto('/templates');
    await expect(page.getByRole('heading', { level: 1, name: 'Template gallery' })).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Property templates' }).getByRole('listitem'),
    ).toHaveCount(3);
    await expect(page.getByRole('list', { name: 'Device sets' })).toContainText(
      'Small office rack',
    );
    await expect(page.getByRole('list', { name: 'Checklist templates' })).toContainText(
      'Camera install',
    );
    await expect(page.getByRole('list', { name: 'Work-order templates' })).toContainText(
      'Office network install',
    );
    await expect(page.getByRole('region', { name: 'Sample client' })).toBeVisible();
    await expectAccessible(page);
  });
});
