// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { shownAccountName, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { backTo, createRoom, expectAccessible, openHistory, openPart } from './ui.ts';

// Checklists: a list made from a template on the property page carries the
// template's steps, two ticks from the checklist page record who and when
// and move the progress line, and the property's history keeps each check.

test.describe('checklists', () => {
  test('makes a commissioning list, checks off two steps, and sees the progress', async ({
    page,
  }) => {
    await signIn(page);
    // Steps and history name the account as the header does: display name, else username.
    const username = await shownAccountName(page);
    const clientName = `Tick Dental ${String(Date.now())}`;
    await createRoom(page, clientName);
    await backTo(page, 'Clinic');
    await openPart(page, 'Work');

    // The property starts with no lists; the add sheet previews the template's steps.
    const section = page.getByRole('region', { name: 'Checklists' });
    await expect(section).toContainText('No checklists yet');
    await section.getByRole('button', { name: 'Add checklist' }).click();
    const form = page.getByRole('form', { name: 'Add checklist' });
    await expect(form.getByLabel('Checklist name')).toHaveValue('Commissioning');
    await expect(form.getByRole('list', { name: 'Steps in Commissioning' })).toContainText(
      'Label every run at both ends',
    );
    await form.getByLabel('Checklist name').fill('Commissioning, day 1');
    await form.getByRole('button', { name: 'Add checklist' }).click();
    await expect(form).toBeHidden();
    const row = section.getByRole('link', { name: /Commissioning, day 1/u });
    await expect(row).toContainText('0 of 10 done');
    await expectAccessible(page);

    // On the list's page, a tap on a step records it at once, with who and when.
    await row.click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Commissioning, day 1' }),
    ).toBeVisible();
    const steps = page.getByRole('list', { name: 'Steps' });
    await expect(steps.getByRole('checkbox')).toHaveCount(10);
    await steps.getByRole('checkbox', { name: 'Label every run at both ends' }).check();
    const first = steps.getByRole('listitem').first();
    await expect(first).toContainText(`Done by ${username}`);
    await expect(first.locator('time')).toBeVisible();
    await steps.getByRole('checkbox', { name: 'Test every run and record the result' }).check();
    await expect(page.getByText('Progress').locator('..')).toContainText('2 of 10 done');
    await expect(
      steps.getByRole('checkbox', { name: 'Label every run at both ends' }),
    ).toBeChecked();
    await expectAccessible(page);

    // A note goes on the step in place.
    await steps.getByRole('button', { name: /^Add note to Test every run/u }).click();
    const noteForm = steps.getByRole('form', { name: /^Note on Test every run/u });
    await noteForm.getByLabel('Note', { exact: true }).fill('Run 7 re-terminated');
    await noteForm.getByRole('button', { name: 'Save note' }).click();
    await expect(noteForm).toBeHidden();
    await expect(steps).toContainText('Run 7 re-terminated');

    // The property shows the progress and keeps each check in its history.
    await page.getByRole('link', { name: 'Back to Clinic' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
    await expect(section.getByRole('link', { name: /Commissioning, day 1/u })).toContainText(
      '2 of 10 done',
    );
    const history = await openHistory(page);
    await expect(history).toContainText(
      `${username} checked off a step on this property · Test every run and record the result`,
    );
    await expect(history).toContainText(
      `${username} added a checklist to this property · Commissioning, day 1`,
    );
  });
});
