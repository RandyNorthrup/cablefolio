// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createRoom, expectAccessible, followCrumb, openPart } from './ui.ts';

// Power: a UPS hands out numbered outlets, a device is plugged into one,
// both devices show the feed, and the report says what the UPS takes down
// with it when it fails.

const HEADER_ROWS = 1;
const UPS_OUTLETS = 4;

test.describe('power feeds', () => {
  test('plugs a switch into a UPS outlet, seen from both devices and the report', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Power ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);

    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('ups');
      await form.getByLabel('Name').fill('UPS 1');
      await form.getByLabel('Outlets').fill(String(UPS_OUTLETS));
    });
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core switch');
    });

    // The UPS lists every outlet it declares, all of them free.
    await main.getByRole('link', { name: /UPS 1/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'UPS 1' })).toBeVisible();
    await openPart(page, 'Connections');
    const outlets = page.getByRole('table', { name: 'Outlets' });
    await expect(outlets.getByRole('row')).toHaveCount(UPS_OUTLETS + HEADER_ROWS);
    await expect(outlets.getByText('Free')).toHaveCount(UPS_OUTLETS);
    await expectAccessible(page);

    // Only devices nothing feeds yet are offered for a free outlet.
    await page.getByRole('button', { name: 'Connect outlet 1' }).click();
    const form = page.getByRole('form', { name: 'Connect' });
    const picker = form.getByLabel('Device on outlet 1');
    await expect(picker.locator('option')).toHaveText([
      'Choose a device',
      'Core switch · Server closet',
    ]);
    await picker.selectOption({ label: 'Core switch · Server closet' });
    await form.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(form).toBeHidden();
    await expect(outlets.getByRole('row').nth(1)).toContainText('Core switch');
    await expect(outlets.getByText('Free')).toHaveCount(UPS_OUTLETS - 1);

    // The other end says where it draws its power from.
    await outlets.getByRole('link', { name: 'Core switch' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Core switch' })).toBeVisible();
    await openPart(page, 'Connections');
    const power = page.getByRole('region', { name: 'Power' });
    await expect(power).toContainText('Fed by UPS 1 outlet 1');
    await expectAccessible(page);

    // And the report carries the outlet table, the fact, and the failure line.
    await followCrumb(page, clientName);
    await openPart(page, 'Reports');
    const href = await main.getByRole('link', { name: 'View report' }).getAttribute('href');
    const report = await page.request.get(href ?? '');
    expect(report.status()).toBe(200);
    const html = await report.text();
    // Each cell names its column (`data-label`) so a phone reads the row as a card.
    expect(html).toContain('<td data-label="Outlet">1</td><td data-label="Feeds">Core switch</td>');
    expect(html).toContain('<dt>Power</dt><dd>UPS 1, outlet 1</dd>');
    expect(html).toContain('If this UPS fails: Core switch');
  });
});
