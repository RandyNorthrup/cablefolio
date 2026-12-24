// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { backTo, createRoom, expectAccessible, headerFact, openPart } from './ui.ts';
import type { Page } from '@playwright/test';

// The handover journeys: a manager writes a checklist template whose steps ask
// for an answer and allow N/A; a list made from it on a property holds its check
// until the answer is in and sets the N/A step aside; the customer signs it
// off, which locks it, and a manager re-opens it; the property scores how
// documented it is; and the team's report carries a QR code beside each room,
// rack, and device.

/** From anywhere: Settings › Checklist templates. */
async function openTemplates(page: Page): Promise<void> {
  await openSettingsSection(page, 'Checklist templates');
  await expect(page.getByRole('heading', { level: 1, name: 'Checklist templates' })).toBeVisible();
}

/** On a property page: add a checklist from the named template and open it. */
async function addChecklistFrom(page: Page, template: string): Promise<void> {
  await openPart(page, 'Work');
  const section = page.getByRole('region', { name: 'Checklists' });
  await section.getByRole('button', { name: 'Add checklist' }).click();
  const form = page.getByRole('form', { name: 'Add checklist' });
  await form.getByLabel('Template').selectOption({ label: template });
  await expect(form.getByLabel('Checklist name')).toHaveValue(template);
  await form.getByRole('button', { name: 'Add checklist' }).click();
  await expect(form).toBeHidden();
  await section.getByRole('link', { name: new RegExp(template, 'u') }).click();
  await expect(page.getByRole('heading', { level: 1, name: template })).toBeVisible();
}

test.describe('handover', () => {
  test('writes a template with step rules, follows it, signs it off, and re-opens it', async ({
    page,
  }) => {
    await signIn(page);
    const stamp = String(Date.now());
    const template = `Survey ${stamp}`;

    await openTemplates(page);
    await page.getByRole('button', { name: 'Add template' }).click();
    const editor = page.getByRole('form', { name: 'Add template' });
    await editor.getByLabel('Template name').fill(template);
    const first = editor.getByRole('group', { name: 'Step 1' });
    await first.getByLabel('What to do').fill('UPS runtime');
    await first.getByLabel('Answer').selectOption('number');
    await first.getByLabel('Unit').fill('min');
    await editor.getByRole('button', { name: 'Add step' }).click();
    const second = editor.getByRole('group', { name: 'Step 2' });
    await second.getByLabel('What to do').fill('Check the cameras');
    await second.getByLabel('Can be marked N/A').check();
    await editor.getByRole('button', { name: 'Add template' }).click();
    await expect(editor).toBeHidden();
    // A template's steps are folded under what they add up to.
    await page
      .getByRole('listitem')
      .filter({ hasText: template })
      .getByText('Show the steps')
      .click();
    const steps = page.getByRole('list', { name: `Steps in ${template}` });
    await expect(steps).toContainText('UPS runtime — a number (min)');
    await expect(steps).toContainText('Check the cameras — N/A allowed');
    await expectAccessible(page);

    await page.goto('/');
    await createRoom(page, `Handover Dental ${stamp}`);
    await backTo(page, 'Clinic');
    await addChecklistFrom(page, template);

    // The answer comes before the check; the N/A step is set aside, not checked.
    const list = page.getByRole('list', { name: 'Steps' });
    const runtime = list.getByRole('checkbox', { name: 'UPS runtime' });
    await expect(runtime).toBeDisabled();
    const answer = list.getByRole('form', { name: 'Answer to UPS runtime' });
    await answer.getByLabel('Answer (min)').fill('42');
    await answer.getByRole('button', { name: 'Save answer' }).click();
    await expect(runtime).toBeEnabled();
    await runtime.check();
    await expect(list).toContainText('Answer: 42 min');
    await list.getByRole('button', { name: 'Mark N/A: Check the cameras' }).click();
    await expect(list).toContainText('Marked N/A by');
    await expect(headerFact(page, 'Progress')).toContainText('1 of 1 done · 1 N/A (100%)');
    await expectAccessible(page);

    // The customer signs with a typed name; the list locks.
    const signoff = page.getByRole('region', { name: 'Customer sign-off' });
    await signoff.getByRole('button', { name: 'Sign off' }).click();
    const sheet = page.getByRole('form', { name: 'Sign off' });
    await sheet.getByLabel('Signer’s name').fill('Ana Ruiz');
    await sheet.getByLabel('Role').fill('Site manager');
    await sheet
      .getByRole('group', { name: 'How they sign' })
      .getByRole('button', { name: 'Type the name' })
      .click();
    await sheet.getByRole('button', { name: 'Sign off' }).click();
    await expect(sheet).toBeHidden();
    await expect(signoff).toContainText('Signed by typing their name: Ana Ruiz, Site manager');
    await expect(runtime).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Edit checklist' })).toHaveCount(0);
    await expect(page.getByRole('form', { name: 'Add step' })).toHaveCount(0);
    await expectAccessible(page);

    // A manager re-opens it, saying why; the earlier signature stays listed.
    await signoff.getByRole('button', { name: 'Re-open' }).click();
    const reopen = page.getByRole('form', { name: 'Re-open' });
    await reopen.getByLabel('Why it is being re-opened').fill('One more camera');
    await reopen.getByRole('button', { name: 'Re-open' }).click();
    await expect(reopen).toBeHidden();
    await expect(signoff).toContainText('Not signed off yet');
    await expect(signoff).toContainText('Earlier sign-offs (1)');
    await expect(page.getByRole('button', { name: 'Edit checklist' })).toBeVisible();
  });

  test('takes a signature drawn on the pad', async ({ page }) => {
    await signIn(page);
    const stamp = String(Date.now());
    await createRoom(page, `Drawn Dental ${stamp}`);
    await backTo(page, 'Clinic');
    await addChecklistFrom(page, 'Handover');
    const signoff = page.getByRole('region', { name: 'Customer sign-off' });
    await signoff.getByRole('button', { name: 'Sign off' }).click();
    const sheet = page.getByRole('form', { name: 'Sign off' });
    await sheet.getByLabel('Signer’s name').fill('Ben Okafor');
    // The sheet slides in, and on a phone the pad sits partly under its
    // sticky footer. A slow browser (Linux WebKit on CI) can hand back the
    // box from before the slide, so a stroke lands on the footer instead.
    // Center the pad in the sheet, hover so the box is read once it has
    // settled, and draw again until the pad says it is signed.
    const pad = sheet.getByLabel(/^Signature pad: /u);
    await expect(async () => {
      await pad.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      await pad.hover();
      const box = await pad.boundingBox();
      expect(box).not.toBeNull();
      const left = (box?.x ?? 0) + (box?.width ?? 0) * 0.1;
      const right = (box?.x ?? 0) + (box?.width ?? 0) * 0.8;
      const middle = (box?.y ?? 0) + (box?.height ?? 0) * 0.4;
      await page.mouse.move(left, middle);
      await page.mouse.down();
      await page.mouse.move((left + right) / 2, middle - 10, { steps: 6 });
      await page.mouse.move(right, middle + 10, { steps: 6 });
      await page.mouse.up();
      await expect(sheet.getByLabel('Signature pad: signed')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await sheet.getByRole('button', { name: 'Sign off' }).click();
    await expect(sheet).toBeHidden();
    const signature = signoff.getByRole('img', { name: 'Signature of Ben Okafor' });
    await expect(signature).toBeVisible();
    await expect
      .poll(async () => await signature.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expectAccessible(page);
  });

  test('scores how documented the property is, and prints QR codes on the team’s report', async ({
    page,
  }) => {
    await signIn(page);
    await createRoom(page, `Score Dental ${String(Date.now())}`);
    await backTo(page, 'Clinic');
    const documentation = page.getByRole('region', { name: 'Documentation' });
    await expect(documentation).toContainText('% documented');
    await documentation.getByText(/^What is missing ·/u).click();
    const gaps = documentation.getByRole('list', { name: 'What is missing' });
    await expect(gaps).toContainText('No contact');
    await expect(gaps).toContainText('Rooms not drawn on a floor plan');
    await expect(gaps.getByRole('link', { name: 'Server closet' })).toBeVisible();
    await expectAccessible(page);

    const propertyId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    const report = await page.request.get(`/api/properties/${propertyId}/report`);
    expect(report.ok()).toBe(true);
    const html = await report.text();
    expect(html).toContain('aria-label="QR code to open Server closet"');
    expect(html).toMatch(/Clinic: \d+% documented/u);
  });
});
