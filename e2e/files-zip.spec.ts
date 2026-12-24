// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from 'node:fs/promises';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, openPart } from './ui.ts';

// A property's photos and files as one zip: a file filed in a room shows
// "Download all" on the property with the zip's size, and the download is a zip
// named for the property.

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer\n%%EOF\n');
/** "PK\x03\x04": the signature every zip opens with. */
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

test.describe('photos and files as a zip', () => {
  test('downloads every file under the property as one zip, its size said first', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E zip ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await openPart(page, 'Photos & files');
    const roomFiles = page.getByRole('region', { name: 'Files' });
    await roomFiles.getByLabel('Choose file').setInputFiles({
      name: 'closet-plan.pdf',
      mimeType: 'application/pdf',
      buffer: PDF_BYTES,
    });
    const upload = page.getByRole('form', { name: 'Add file' });
    await upload.getByRole('button', { name: 'Upload file' }).click();
    await expect(upload).toBeHidden();

    await page.getByRole('link', { name: 'Clinic', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    await openPart(page, 'Documents');
    const files = page.getByRole('region', { name: 'Files' });
    const link = files.getByRole('link', { name: /^Download all photos and files: 1 file, /u });
    await expect(link).toBeVisible();
    await expect(link).toHaveText('Download all');
    await expectAccessible(page);

    const download = page.waitForEvent('download');
    await link.click();
    const zip = await download;
    expect(zip.suggestedFilename()).toBe('Clinic-files.zip');
    const bytes = await readFile(await zip.path());
    expect([...bytes.subarray(0, ZIP_SIGNATURE.length)]).toEqual(ZIP_SIGNATURE);
    expect(bytes.includes(Buffer.from('Server closet/closet-plan.pdf'))).toBe(true);
  });
});
