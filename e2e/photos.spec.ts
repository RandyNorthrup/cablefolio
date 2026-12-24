// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PNG_1X1_BASE64 } from '../test/images.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, followCrumb, openMoreActions, openPart } from './ui.ts';

// Journey 3 of the brief on every device project: attach a photo to a room
// through the real file picker, view it, caption it, archive it with a
// reason, find it in the archive with the record, restore it, and (as the
// owner) delete it for good. The picked file is a genuine PNG so the
// browser's decoder and canvas do the resize the app relies on.

test.describe('photos', () => {
  test('attach, view, caption, archive, restore, and delete a photo on a room', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E photo ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await openPart(page, 'Photos & files');
    const main = page.getByRole('main');
    // Drawing on the canvas with synthetic pointer events is unreliable under
    // phone emulation; the annotate step runs on desktop, the rest everywhere.
    const phone = (page.viewportSize()?.width ?? 0) < 700;

    await expect(main.getByText('No photos yet.')).toBeVisible();
    await main.getByLabel('Choose photos').setInputFiles({
      name: 'closet.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    });
    // A picked photo waits in a panel for an optional caption before it
    // uploads, with the date the file carried (a PNG carries none) and a
    // place to tag it and to draw on it.
    const upload = page.getByRole('form', { name: 'Add photo' });
    await expect(upload.getByText('Date unknown')).toBeVisible();
    // Geolocation is not granted to the test browser, so the panel says the
    // photo is going up without a position rather than leaving the line blank —
    // and the upload goes ahead all the same.
    await expect(
      upload.getByText('Location not recorded — the upload goes ahead without one.'),
    ).toBeVisible();
    await upload.getByRole('button', { name: 'rack front', exact: true }).click();
    await expect(upload.getByRole('button', { name: 'Remove tag rack front' })).toBeVisible();

    // Drawing on it before it goes up: an arrow burned into the image.
    if (!phone) {
      await upload.getByRole('button', { name: 'Annotate' }).click();
      const drawing = page.getByRole('dialog', { name: 'Annotate closet.png' });
      await expect(drawing).toBeVisible();
      const canvas = drawing.getByLabel('Marks on the photo: 0');
      // The canvas takes the picture's size once the picture has loaded, and
      // a drag before that lands on nothing; hovering waits for the dialog to
      // finish sliding in, so the box read next is where the canvas will stay.
      await expect(canvas).toHaveAttribute('width', /^[1-9]/u);
      await canvas.hover();
      const box = await canvas.boundingBox();
      if (box === null) {
        throw new Error('the drawing canvas has no box');
      }
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 8 });
      await page.mouse.up();
      await expect(drawing.getByLabel('Marks on the photo: 1')).toBeVisible();
      await drawing.getByRole('button', { name: 'Done' }).click();
      await expect(upload.getByRole('button', { name: 'Annotated: 1 mark' })).toBeVisible();
    }

    await upload.getByRole('button', { name: 'Upload photo' }).click();
    await expect(upload).toBeHidden();
    const thumb = main.getByRole('button', { name: 'Open photo' });
    await expect(thumb).toBeVisible();
    // The thumbnail loads lazily; on a phone the gallery sits below the fold.
    await thumb.scrollIntoViewIfNeeded();
    await expect(thumb.locator('img')).toHaveJSProperty('complete', true);
    await expectAccessible(page);

    await thumb.click();
    const dialog = page.getByRole('dialog', { name: 'Photo' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('img')).toHaveJSProperty('complete', true);
    // The tag it was filed with, and the date its file did not carry.
    await expect(dialog.getByRole('list', { name: 'Tags' })).toHaveText('rack front');
    await expect(dialog.getByText('Date unknown')).toBeVisible();
    // No position was allowed, so the viewer says so rather than showing a place.
    await expect(dialog.getByText('Location not recorded')).toBeVisible();
    await dialog.getByLabel('Caption', { exact: true }).fill('Patch panel, rear');
    await dialog.getByRole('button', { name: 'Save caption' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Caption saved.');
    await expectAccessible(page);

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(main.getByRole('button', { name: 'Open photo: Patch panel, rear' })).toBeVisible();

    // Archiving needs a reason; the photo leaves the gallery for the archive.
    await main.getByRole('button', { name: 'Open photo: Patch panel, rear' }).click();
    await dialog.getByRole('button', { name: 'Archive…' }).click();
    const archiveForm = dialog.getByRole('form', { name: 'Archive photo' });
    await archiveForm.getByLabel('Reason').fill('Panel replaced');
    await archiveForm.getByRole('button', { name: 'Archive photo' }).click();
    await expect(dialog).toBeHidden();
    await expect(main.getByText('No photos yet.')).toBeVisible();

    await main.getByRole('button', { name: 'Show archived photos (1)' }).click();
    const archived = main.getByRole('list', { name: 'Archived photos' });
    await expect(archived).toContainText('Patch panel, rear');
    await expect(archived).toContainText(/Archived .* by \S+: Panel replaced/u);
    await expectAccessible(page);

    // The archived photo opens with its record and can be restored.
    await archived.getByRole('button', { name: 'Open archived photo: Patch panel, rear' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Archived .* by \S+: Panel replaced/u);
    await dialog.getByRole('button', { name: 'Restore' }).click();
    await expect(dialog).toBeHidden();
    await expect(main.getByRole('button', { name: 'Open photo: Patch panel, rear' })).toBeVisible();
    await expect(main.getByRole('button', { name: /Show archived/u })).toHaveCount(0);

    // Deleting for good is a manager's move on an archived photo only.
    await main.getByRole('button', { name: 'Open photo: Patch panel, rear' }).click();
    await expect(dialog.getByRole('button', { name: 'Delete permanently' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Archive…' }).click();
    await dialog.getByRole('form', { name: 'Archive photo' }).getByLabel('Reason').fill('Blurry');
    await dialog.getByRole('button', { name: 'Archive photo' }).click();
    await expect(dialog).toBeHidden();
    // The archive toggle was left open earlier, so the list shows straight away.
    await expect(main.getByRole('button', { name: 'Hide archived photos (1)' })).toBeVisible();
    await main
      .getByRole('list', { name: 'Archived photos' })
      .getByRole('button', { name: 'Open archived photo: Patch panel, rear' })
      .click();
    await dialog.getByRole('button', { name: 'Delete permanently' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete photo for good?' });
    await expect(confirm).toBeVisible();
    await expectAccessible(page);
    await confirm.getByRole('button', { name: 'Delete for good' }).click();
    await expect(confirm).toBeHidden();
    await expect(main.getByText('No photos yet.')).toBeVisible();
    await expect(main.getByRole('button', { name: /Show archived/u })).toHaveCount(0);
  });

  test('lists a property’s photos in time order and pairs a before with an after', async ({
    page,
  }, testInfo) => {
    const clientName = `E2E timeline ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await openPart(page, 'Photos & files');
    const main = page.getByRole('main');

    // Two photos on the room, tagged so the timeline's filter has something
    // to narrow to. Neither file carries an EXIF date, so both fall back to
    // the moment they were filed — which is what the timeline orders by.
    for (const [caption, tag] of [
      ['Empty rack', 'before'],
      ['Rack loaded', 'after'],
    ] as const) {
      await main.getByLabel('Choose photos').setInputFiles({
        name: `${tag}.png`,
        mimeType: 'image/png',
        buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
      });
      const upload = page.getByRole('form', { name: 'Add photo' });
      await upload.getByRole('button', { name: tag, exact: true }).click();
      await upload.getByLabel(`Caption for ${tag}.png`).fill(caption);
      await upload.getByRole('button', { name: 'Upload photo' }).click();
      await expect(upload).toBeHidden();
      await expect(main.getByRole('button', { name: `Open photo: ${caption}` })).toBeVisible();
    }

    // The timeline is reached from the property.
    await followCrumb(page, 'Clinic');
    await openPart(page, 'Documents');
    // The property has no photos of its own, and its Photos section says where
    // its two are rather than that there are none.
    await expect(
      main.getByText(/^No photos on the property itself — 2 across its rooms and devices:/u),
    ).toBeVisible();
    await expect(main.getByRole('link', { name: 'open the photo timeline' })).toHaveAttribute(
      'href',
      /\/properties\/[^/]+\/photos$/u,
    );
    // The section's line above leads there too; this is the page's own action.
    const more = await openMoreActions(page);
    await more.getByRole('link', { name: 'Photo timeline' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Photos at Clinic' })).toBeVisible();
    await expect(main.getByText('2 photos', { exact: true })).toBeVisible();
    await expect(main.getByText('Empty rack')).toBeVisible();
    await expect(main.getByText('Rack loaded')).toBeVisible();
    await expectAccessible(page);

    // One tag at a time narrows the list, and the count says so.
    await main.getByLabel('Tag').selectOption('after');
    await expect(main.getByText('1 photo of 2', { exact: true })).toBeVisible();
    await expect(main.getByText('Empty rack')).toHaveCount(0);
    await main.getByLabel('Tag').selectOption('');

    // Two photos chosen become a before and an after, oldest first whatever
    // order they were tapped in.
    const compare = main.getByRole('button', { name: 'Compare' });
    await compare.nth(1).click();
    await compare.nth(0).click();
    const pair = main.getByRole('region', { name: 'Before and after' });
    await expect(pair).toBeVisible();
    await expect(pair.getByRole('figure').first()).toContainText('Before');
    await expect(pair.getByRole('figure').first()).toContainText('Empty rack');
    await expect(pair.getByRole('figure').nth(1)).toContainText('After');
    await expect(pair.getByRole('figure').nth(1)).toContainText('Rack loaded');
    await expectAccessible(page);

    await pair.getByRole('button', { name: 'Clear the comparison' }).click();
    await expect(pair).toBeHidden();
  });
});
