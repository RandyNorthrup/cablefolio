// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { digestSettingsSchema } from '../shared/schemas/digest.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { backTo, createRoom, expectAccessible, localDay, openPart } from './ui.ts';

// The expiry digest as a person sees it: the profile says what the digest lists
// and that it polls nothing, and, when it cannot be sent, that it stays off and
// why. Whether mail is set up is the dev server's own setting (MAIL_FROM in
// .dev.vars; CI has none), so the spec reads it from the API and holds the page
// to it. A checklist given a due date in the past is on the attention list,
// which is what the digest reads.

test.describe('expiry digest', () => {
  test('explains the digest, and an overdue checklist needs attention', async ({
    page,
  }, testInfo) => {
    await signIn(page);
    await page.goto('/profile');
    const section = page.getByRole('region', { name: 'Expiry digest' });
    await expect(section).toContainText('polls nothing');
    await expect(section).toContainText('Checklists past their due date');
    const reply = await page.request.get('/api/users/me/digest');
    const digest = digestSettingsSchema.parse(await reply.json());
    const blocked = digest.mail
      ? digest.email === ''
        ? 'Add an email address under About you first'
        : null
      : 'Mail is not set up on this deployment';
    if (blocked !== null) {
      await expect(section).toContainText(blocked);
    }
    await expect(section.getByRole('button', { name: 'Weekly' })).toBeEnabled({
      enabled: blocked === null,
    });
    await expectAccessible(page);

    const clientName = `Digest Co ${testInfo.project.name} ${String(Date.now())}`;
    await page.goto('/');
    await createRoom(page, clientName);
    await backTo(page, 'Clinic');
    await openPart(page, 'Work');
    const checklists = page.getByRole('region', { name: 'Checklists' });
    await checklists.getByRole('button', { name: 'Add checklist' }).click();
    const form = page.getByRole('form', { name: 'Add checklist' });
    const listName = `Overdue survey ${String(Date.now())}`;
    await form.getByLabel('Checklist name').fill(listName);
    await form.getByLabel('Due by').fill('2025-01-15');
    await form.getByRole('button', { name: 'Add checklist' }).click();
    await expect(form).toBeHidden();
    await expect(checklists.getByRole('link', { name: new RegExp(listName, 'u') })).toContainText(
      'Due',
    );

    await page.goto('/attention#checklists-overdue');
    const overdue = page.getByRole('region', { name: 'Checklists past their due date' });
    await expect(overdue).toContainText(listName);
    // The stored day is drawn as the reader's locale writes it.
    await expect(overdue).toContainText(`was due ${await localDay(page, '2025-01-15')}`);
  });
});
