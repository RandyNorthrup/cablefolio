// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createRoom, expectAccessible, headerSearch } from './ui.ts';

// Identifying things on site: a device with more than one MAC is
// found by any of them typed any way; the label reader's OCR engine is served
// from this origin and offered beside barcodes in the scan sheet. Reading a
// real label needs a camera and writing a tag needs NFC hardware, so those
// halves are covered by the client tests instead.

/** Six hex digits that differ from run to run, so a MAC is this run's alone. */
function runDigits(): string {
  return Date.now().toString(16).slice(-6).padStart(6, '0');
}

test.describe('identify', () => {
  test('a device with two MACs is found by the second one typed without separators', async ({
    page,
  }) => {
    await signIn(page);
    const digits = runDigits();
    const pairs = digits.match(/../gu) ?? [];
    const second = `02:a1:00:${pairs.join(':')}`;
    await createRoom(page, `Identify ${digits}`);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('server_nas');
      await form.getByLabel('Name').fill(`NAS ${digits}`);
      await form.getByRole('textbox', { name: 'MAC address' }).fill(`02:a0:00:${pairs.join(':')}`);
      await form.getByRole('button', { name: 'Add MAC' }).click();
      // Typed upper case with dashes; stored as colon pairs once the field is left.
      await form
        .getByLabel('Other MAC 1', { exact: true })
        .fill(second.toUpperCase().replaceAll(':', '-'));
      await form.getByLabel('Other MAC 1 port').fill('NIC 2');
    });
    await page
      .getByRole('link', { name: `NAS ${digits}` })
      .first()
      .click();
    await expect(page.getByText(`${second} (NIC 2)`)).toBeVisible();

    const box = await headerSearch(page);
    await box.fill(second.replaceAll(':', '').toUpperCase());
    await box.press('Enter');
    await expect(page.getByText(`MAC ${second} (NIC 2)`)).toBeVisible();
    await expectAccessible(page);
  });

  test('the OCR engine is served from this origin, under its versioned path', async ({
    request,
  }) => {
    const worker = await request.get('/ocr/tesseract-7.0.0/worker.min.js');
    expect(worker.status()).toBe(200);
    expect(worker.headers()['content-type']).toContain('javascript');
    const model = await request.get('/ocr/tesseract-7.0.0/eng.traineddata.gz');
    expect(model.status()).toBe(200);
    const bytes = await model.body();
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    const core = await request.get('/ocr/tesseract-7.0.0/tesseract-core-simd-lstm.wasm.js');
    expect(core.status()).toBe(200);
  });

  test('the phone’s scan sheet offers reading a label’s text beside barcodes', async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'the scan button is offered on a phone, which goes to site');
    await signIn(page);
    await page.getByRole('button', { name: 'Scan a code' }).click();
    const sheet = page.getByRole('dialog', { name: 'Scan a code' });
    await expect(sheet.getByRole('group', { name: 'Read with' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Text' }).click();
    await expect(sheet.getByRole('button', { name: 'Text' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expectAccessible(page);
  });
});
