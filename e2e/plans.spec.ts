// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PNG_1X1_BASE64 } from '../test/images.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, backTo, createRoom, expectAccessible, openPart, rowList } from './ui.ts';

// The light floor plan on a room page: upload a picture of the floor as a plan,
// pin a device onto it, photograph that device from its own pin, reload to
// prove the position was saved, then open the report and find the plan drawn
// there with a numbered marker and a legend. The picked file is a genuine PNG
// so the browser really decodes and draws it.

test.describe('floor plans', () => {
  test('upload a plan, pin a device, keep it across a reload, and print it', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E plan ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    // A device to pin, then the plan itself.
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('switch');
      await form.getByLabel('Name').fill('Core switch');
    });
    await openPart(page, 'Floor plan');
    const section = page.getByRole('region', { name: 'Floor plan' });
    await expect(section.getByText('No floor plan yet.')).toBeVisible();
    await section.getByLabel('Choose a plan image').setInputFiles({
      name: 'ground.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    });
    const upload = page.getByRole('form', { name: 'Add file' });
    // The sheet opens on the plan kind, so the picture is filed as a plan.
    await expect(upload.getByLabel('Kind')).toHaveValue('plan');
    await upload.getByLabel('Title').fill('Ground floor');
    await upload.getByRole('button', { name: 'Upload file' }).click();
    await expect(upload).toBeHidden();

    const image = section.getByAltText('Floor plan: Ground floor');
    await expect(image).toBeVisible();
    await expect(image).toHaveJSProperty('complete', true);
    await expectAccessible(page);

    // Place the switch by tapping the plan a quarter across and down.
    await section.getByRole('button', { name: 'Edit pins' }).click();
    await section.getByLabel('What to place').selectOption({ label: 'Core switch' });
    const surface = section.getByRole('button', { name: 'Place Core switch on the plan' });
    // The plan sits below the fold on a phone; the click needs it on screen.
    await surface.scrollIntoViewIfNeeded();
    const box = await surface.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(
      (box?.x ?? 0) + (box?.width ?? 0) / 4,
      (box?.y ?? 0) + (box?.height ?? 0) / 4,
    );
    const marker = section.getByRole('button', { name: 'Move the pin for Core switch' });
    await expect(marker).toBeVisible();

    // The camera on the selected pin files its photo on the device itself, from
    // where the technician is standing.
    await marker.click();
    await section.getByLabel('Take a photo of Core switch').setInputFiles({
      name: 'core.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    });
    await expect(section.getByText('Photo filed on Core switch.')).toBeVisible();
    // It landed on the device, not on the room the plan hangs off.
    await backTo(page, 'Clinic');
    await page.getByRole('main').getByRole('link', { name: 'Server closet' }).click();
    await rowList(page, 'Devices')
      .getByRole('link', { name: /Core switch/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Core switch' })).toBeVisible();
    await openPart(page, 'Photos & files');
    await expect(page.getByRole('button', { name: /^Open photo/u })).toBeVisible();
    await backTo(page, 'Server closet');
    await openPart(page, 'Floor plan');

    // The position is on the server, not in the page: it survives a reload.
    await page.reload();
    const pin = page
      .getByRole('region', { name: 'Floor plan' })
      .getByRole('link', { name: 'Open Core switch' });
    await expect(pin).toBeVisible();
    const left = await pin.evaluate((element) => element.style.left);
    expect(Number.parseFloat(left)).toBeGreaterThan(0);
    expect(Number.parseFloat(left)).toBeLessThan(100);
    await expectAccessible(page);

    // The report draws the plan with the pin numbered and named in a legend.
    await backTo(page, 'Clinic');
    const propertyId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    const report = await page.request.get(`/api/properties/${propertyId}/report`);
    expect(report.status()).toBe(200);
    const html = await report.text();
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('<circle');
    expect(html).toContain('Ground floor — 1 Core switch');
  });
});
