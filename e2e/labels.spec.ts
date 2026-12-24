// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addViaSection,
  createRoom,
  expectAccessible,
  followCrumb,
  openMoreActions,
  openPart,
} from './ui.ts';

// Label sheets: from a property page, the Labels page draws a QR code per room,
// rack, and device that opens the node's page, and the same rows download as
// CSV beside the report. The room and property stickers are what let a
// technician scan the room and then the device.

test.describe('labels', () => {
  test('a property prints a QR label per rack and device, and offers the CSV downloads', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'label sheets are printed from a desk');
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, `Labels ${suffix}`);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('AP Lobby');
    });
    await addViaSection(page, 'Add rack', async (form) => {
      await form.getByLabel('Rack name').fill('Rack 1');
    });
    await followCrumb(page, 'Clinic');
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    const main = page.getByRole('main');
    await openPart(page, 'Reports');
    const csvHref = await main.getByRole('link', { name: 'Labels CSV' }).getAttribute('href');
    expect(csvHref).toMatch(/^\/api\/properties\/[0-9a-f-]+\/labels\.csv$/u);

    await openMoreActions(page);
    await main.getByRole('link', { name: 'Labels', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Labels for Clinic' })).toBeVisible();
    const sheet = page.getByRole('list', { name: 'Label sheet 1' });
    await expect(sheet).toBeVisible();
    const codes = sheet.getByRole('img', { name: /^QR code opening/u });
    // The room's own sticker prints by default, beside the rack and the device.
    await expect(codes).toHaveCount(3);
    await expect(sheet.getByRole('img', { name: 'QR code opening Server closet' })).toBeVisible();
    await expect(sheet.getByRole('img', { name: 'QR code opening Rack 1' })).toHaveAttribute(
      'src',
      /^data:image\/svg\+xml/u,
    );
    await expect(sheet).toContainText('Clinic › Server closet');
    await expect(page.getByText('3 labels on 1 sheet.')).toBeVisible();
    await expectAccessible(page);

    // The CSV names the same rows with the address each code opens: the tag
    // page, which a finder of the tag may see and a member passes through.
    const csv = await page.request.get(csvHref ?? '');
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    const text = await csv.text();
    const origin = new URL(page.url()).origin;
    expect(text).toContain('kind,name,type,path,url');
    expect(text).toContain(`rack,Rack 1,Rack,Clinic › Server closet,${origin}/share/tag/racks/`);
    expect(text).toContain(
      `device,AP Lobby,Access point,Clinic › Server closet,${origin}/share/tag/items/`,
    );
    expect(text).toContain(`room,Server closet,Room,Clinic,${origin}/share/tag/rooms/`);
    // A property has nothing above it on its own sheet, so its path column is
    // its address — what tells one site's sticker from another's.
    expect(text).toContain(`property,Clinic,Business,Springfield,${origin}/share/tag/properties/`);

    // Tape lays the same labels out one to a page.
    await page.getByLabel('Stock').selectOption('tape-24');
    await expect(page.getByRole('list', { name: 'Tape labels' })).toBeVisible();
    await expect(page.getByText('3 labels.')).toBeVisible();

    // The property's own sticker is one label, asked for rather than printed
    // by default: one door needs one sticker, not a sheet.
    await page.getByRole('checkbox', { name: 'Property' }).check();
    await expect(page.getByRole('img', { name: 'QR code opening Clinic' })).toBeVisible();
    await expect(page.getByText('4 labels.')).toBeVisible();

    // An A4 sheet, and only the lines asked for under each name; both choices
    // stay on this device for the next print.
    await page.getByLabel('Stock').selectOption('avery-l7160');
    const a4 = page.getByRole('list', { name: 'Label sheet 1' });
    await expect(a4).toHaveAttribute('data-page', 'a4-sheet');
    await expect(page.getByText('4 labels on 1 sheet.')).toBeVisible();
    await page.getByRole('checkbox', { name: 'Path' }).uncheck();
    await expect(a4).not.toContainText('Clinic › Server closet');
    await page.reload();
    await expect(page.getByLabel('Stock')).toHaveValue('avery-l7160');
    await expect(page.getByRole('checkbox', { name: 'Path' })).not.toBeChecked();
    await expectAccessible(page);
  });
});
