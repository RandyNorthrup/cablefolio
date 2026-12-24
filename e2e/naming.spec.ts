// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { IDENTIFIER_MAX_LENGTH } from '../shared/constants.ts';
import { namingSchemeSchema } from '../shared/naming.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createRoom, expectAccessible, openPortsTable, rowList } from './ui.ts';

test('short IDs stay separate from names and form complete port paths', async ({
  page,
}, testInfo) => {
  await signIn(page);
  const response = await page.request.get('/api/naming');
  expect(response.ok()).toBe(true);
  const original = namingSchemeSchema.parse(await response.json());
  const origin = new URL(page.url()).origin;
  try {
    await page.goto('/naming');
    await page.getByLabel('ID prefix').fill('CORE');
    await page.getByLabel('Separator').fill('');
    await page.getByLabel('Minimum digits').fill('2');
    await page.getByLabel('Require uppercase short IDs').check();
    await page.getByRole('button', { name: 'Save naming scheme' }).click();
    await expect(page.getByText('Naming scheme saved. Existing IDs stay unchanged.')).toBeVisible();
    await expectAccessible(page);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await page.screenshot({ path: testInfo.outputPath('naming-settings.png'), fullPage: true });

    await page.goto('/');
    await createRoom(page, `Naming ${testInfo.project.name} ${String(Date.now())}`);
    await addViaSection(page, 'Add rack', async (form) => {
      await form.getByLabel('Rack name').fill('Network cabinet');
    });
    await page
      .getByRole('main')
      .getByRole('link', { name: /Network cabinet/u })
      .click();
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name', { exact: true }).fill('Legacy switch 77');
      await form.getByLabel('Port count', { exact: true }).selectOption('24');
    });
    await rowList(page, 'Mounted devices')
      .getByRole('link', { name: /Legacy switch 77/u })
      .click();
    const itemUrl = page.url();
    await expect(page.getByRole('heading', { level: 1, name: 'Legacy switch 77' })).toBeVisible();
    await expect(page.getByLabel('Short ID', { exact: true })).toHaveText('CORE01');
    await expect(page.getByLabel('Short ID path')).toHaveText(/\/CORE01$/u);
    await page.getByRole('button', { name: 'Edit switch', exact: true }).click();
    const form = page.getByRole('form', { name: 'Save device' });
    await form.getByLabel('Short ID', { exact: true }).fill('lower');
    await form.getByRole('button', { name: 'Save device' }).click();
    await expect(form.getByRole('alert')).toContainText('uppercase');
    await form.getByLabel('Short ID', { exact: true }).fill('CORE-MAIN');
    await form.getByRole('button', { name: 'Save device' }).click();
    await expect(form).toBeHidden();
    expect(page.url()).toBe(itemUrl);
    await expect(page.getByLabel('Short ID', { exact: true })).toHaveText('CORE-MAIN');
    await openPortsTable(page);
    await expect(page.getByText(/\/CORE-MAIN\/1–24$/u)).toBeVisible();
    await expectAccessible(page);
    await page.screenshot({ path: testInfo.outputPath('naming-ports.png'), fullPage: true });
    const dimensions = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
    // A valid ID at the schema boundary must remain readable on a narrow phone.
    await page.goto(itemUrl);
    await page.getByRole('button', { name: 'Edit switch', exact: true }).click();
    const longIdForm = page.getByRole('form', { name: 'Save device' });
    const longId = 'W'.repeat(IDENTIFIER_MAX_LENGTH);
    await longIdForm.getByLabel('Short ID', { exact: true }).fill(longId);
    await longIdForm.getByRole('button', { name: 'Save device' }).click();
    await expect(longIdForm).toBeHidden();
    await expect(page.getByLabel('Short ID', { exact: true })).toHaveText(longId);
    const longDimensions = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(longDimensions.document).toBeLessThanOrEqual(longDimensions.viewport);
  } finally {
    const restored = await page.request.put('/api/naming', {
      data: original,
      headers: { Origin: origin },
    });
    expect(restored.ok()).toBe(true);
  }
});

test('a newly queued device opens offline with its real ancestor path and gets an ID after sync', async ({
  page,
}, testInfo) => {
  await signIn(page);
  await createRoom(page, `Offline naming ${testInfo.project.name} ${String(Date.now())}`);
  try {
    await page.context().setOffline(true);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name', { exact: true }).fill('Offline AP');
    });
    await rowList(page, 'Devices')
      .getByRole('link', { name: /Offline AP/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Offline AP' })).toBeVisible();
    await expect(page.getByLabel('Short ID', { exact: true })).toHaveText('ID pending sync');
    await expect(page.getByLabel('Short ID path')).toHaveText(
      /\/PR01\/RM01\/\[ID pending sync\]$/u,
    );
    await page.screenshot({
      path: testInfo.outputPath('naming-offline-create.png'),
      fullPage: true,
    });
    const endpoint = `/api${new URL(page.url()).pathname}`;
    await page.context().setOffline(false);
    await expect
      .poll(async () => {
        const response = await page.request.get(endpoint);
        return response.status();
      })
      .toBe(200);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Offline AP' })).toBeVisible();
    await expect(page.getByLabel('Short ID', { exact: true })).toHaveText('AP01');
  } finally {
    await page.context().setOffline(false);
  }
});
