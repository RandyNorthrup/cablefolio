// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { wavHeader } from '../test/images.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, openPart } from './ui.ts';

// A file on a node through the real picker: a small PDF goes up with a kind and
// a title, is listed with a link to its bytes, opens in its sheet, is archived
// with a reason, and comes back from the archive. A memo goes the same way and
// then plays where it is listed.

/** The smallest thing the Worker takes for a PDF: the signature and a trailer. */
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer\n%%EOF\n');
/** The smallest thing the Worker takes for an audio memo: a RIFF/WAVE header. */
const WAV_BYTES = Buffer.from(wavHeader());

test.describe('attachments', () => {
  test('upload, open, archive, and restore a PDF on a room', async ({ page }, testInfo) => {
    const clientName = `E2E files ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await openPart(page, 'Photos & files');
    const files = page.getByRole('region', { name: 'Files' });
    await expect(files.getByText('No files yet.')).toBeVisible();

    await files.getByLabel('Choose file').setInputFiles({
      name: 'closet-plan.pdf',
      mimeType: 'application/pdf',
      buffer: PDF_BYTES,
    });
    // A picked file waits in a panel for its kind and a title before it uploads.
    const upload = page.getByRole('form', { name: 'Add file' });
    await expect(upload).toContainText('closet-plan.pdf');
    await upload.getByLabel('Kind').selectOption('plan');
    await upload.getByLabel('Title').fill('Closet plan');
    await upload.getByRole('button', { name: 'Upload file' }).click();
    await expect(upload).toBeHidden();

    const list = files.getByRole('list', { name: 'Files' });
    const link = list.getByRole('link', { name: 'Closet plan' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /^\/api\/attachments\/[\w-]+\/file$/u);
    await expect(list).toContainText('Plan');
    await expect(list).toContainText('closet-plan.pdf');
    await expectAccessible(page);

    // The bytes come back through the link's address, inline, with the session.
    const href = await link.getAttribute('href');
    const served = await page.request.get(href ?? '');
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toBe('application/pdf');
    expect(served.headers()['content-disposition']).toBe('inline; filename="closet-plan.pdf"');

    // The sheet edits the title and archives with a reason.
    await files.getByRole('button', { name: 'Edit file: Closet plan' }).click();
    const dialog = page.getByRole('dialog', { name: 'File' });
    await expect(dialog).toContainText('closet-plan.pdf');
    await dialog.getByLabel('Title').fill('Closet plan, rev A');
    await dialog.getByRole('button', { name: 'Save file' }).click();
    await expect(dialog.getByRole('status')).toHaveText('File saved.');
    await dialog.getByRole('button', { name: 'Archive…' }).click();
    const archiveForm = dialog.getByRole('form', { name: 'Archive file' });
    await archiveForm.getByLabel('Reason').fill('Superseded by rev B');
    await archiveForm.getByRole('button', { name: 'Archive file' }).click();
    await expect(dialog).toBeHidden();
    await expect(files.getByText('No files yet.')).toBeVisible();

    await files.getByRole('button', { name: 'Show archived files (1)' }).click();
    const archived = files.getByRole('list', { name: 'Archived files' });
    await expect(archived).toContainText('Closet plan, rev A');
    // Named as the header names the account: a display name may hold spaces.
    await expect(archived).toContainText(/Archived .* by .+: Superseded by rev B/u);
    await expectAccessible(page);

    // The archived file opens with its record and can be restored.
    await archived.getByRole('button', { name: 'Open archived file: Closet plan, rev A' }).click();
    await expect(dialog).toContainText(/Archived .* by .+: Superseded by rev B/u);
    await dialog.getByRole('button', { name: 'Restore' }).click();
    await expect(dialog).toBeHidden();
    await expect(list.getByRole('link', { name: 'Closet plan, rev A' })).toBeVisible();
    await expect(files.getByRole('button', { name: /archived files/u })).toHaveCount(0);
  });

  test('files an audio memo and plays it where it is listed', async ({ page }, testInfo) => {
    const clientName = `E2E memo ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await openPart(page, 'Photos & files');
    const files = page.getByRole('region', { name: 'Files' });

    // The bytes are what decide the type: a RIFF/WAVE header is an audio memo
    // whatever the browser called the file.
    await files.getByLabel('Choose file').setInputFiles({
      name: 'riser-note.wav',
      mimeType: 'application/octet-stream',
      buffer: WAV_BYTES,
    });
    const upload = page.getByRole('form', { name: 'Add file' });
    await upload.getByLabel('Kind').selectOption('audio');
    await upload.getByLabel('Title').fill('What the riser looked like');
    await upload.getByRole('button', { name: 'Upload file' }).click();
    await expect(upload).toBeHidden();

    const list = files.getByRole('list', { name: 'Files' });
    await expect(list).toContainText('Audio memo');
    const player = list.getByLabel('Audio memo: What the riser looked like');
    await expect(player).toBeVisible();
    // Nothing is fetched until someone presses play.
    await expect(player).toHaveAttribute('preload', 'none');
    await expectAccessible(page);

    // The memo is served inline, under the type its bytes turned out to be.
    const href = await list
      .getByRole('link', { name: 'What the riser looked like' })
      .getAttribute('href');
    const served = await page.request.get(href ?? '');
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toBe('audio/wav');
    expect(served.headers()['content-disposition']).toBe('inline; filename="riser-note.wav"');

    // A file that is not a recording cannot be filed as one, and the refusal
    // says why rather than storing it under a kind its bytes do not support.
    await files.getByLabel('Choose file').setInputFiles({
      name: 'not-a-memo.pdf',
      mimeType: 'application/pdf',
      buffer: PDF_BYTES,
    });
    const second = page.getByRole('form', { name: 'Add file' });
    await second.getByLabel('Kind').selectOption('video');
    await second.getByRole('button', { name: 'Upload file' }).click();
    await expect(files.getByText(/not a recording/u)).toBeVisible();
  });
});
