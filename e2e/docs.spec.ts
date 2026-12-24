// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { addViaSection, createClient, expectAccessible, openHistory, openPart } from './ui.ts';

// A client's knowledge base and its expiring records: a record added on the
// client page is flagged when its expiry is near, and an article written from a
// template is listed in the Docs section and kept in the client's history.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A date `offset` days from now, 'YYYY-MM-DD', for the expiry field. */
function day(offset: number): string {
  return new Date(Date.now() + offset * MS_PER_DAY).toISOString().slice(0, 'YYYY-MM-DD'.length);
}

test.describe('Docs and records', () => {
  test('tracks an expiring record and writes an article from a template', async ({
    page,
  }, testInfo) => {
    const clientName = `Docs ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);

    // A new client, then straight to its page.
    await createClient(page, clientName);
    await openPart(page, 'Documents');

    // A record expiring within the horizon is flagged "Expiring soon".
    const records = page.getByRole('region', { name: 'Records' });
    await expect(records).toContainText('No records yet');
    await addViaSection(page, 'Add record', async (form) => {
      await form.getByLabel('Kind').selectOption('ssl_certificate');
      await form.getByLabel('Name').fill('wildcard.example.com');
      await form.getByLabel('Expiry').fill(day(20));
    });
    const list = records.getByRole('list', { name: 'Records' });
    await expect(list).toContainText('wildcard.example.com');
    await expect(list).toContainText('Expiring soon');
    await expectAccessible(page);

    // An article started from a template, saved, and then listed in Articles.
    await page
      .getByRole('region', { name: 'Articles' })
      .getByRole('button', { name: 'New article' })
      .click();
    await expect(page.getByLabel('Title')).toHaveValue('Untitled article');
    await page.getByLabel('Start from a template').selectOption('reboot_order');
    await expect(page.getByLabel('Title')).toHaveValue('Reboot order');
    await expect(page.getByLabel('Body (Markdown)')).toHaveValue(/Power the equipment back on/u);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // Saved, the page reads the Markdown as headings and lists.
    await expect(page.getByRole('heading', { level: 2, name: 'Reboot order' })).toBeVisible();
    await expectAccessible(page);

    // The article wears the trail every node page does; its back arrow leads to
    // the client.
    await page.getByRole('link', { name: `Back to ${clientName}`, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
    const docs = page.getByRole('region', { name: 'Articles' });
    await expect(docs.getByRole('link', { name: 'Reboot order' })).toBeVisible();

    // Both writes are in the client's history.
    const history = await openHistory(page);
    await expect(history).toContainText('added a record to this client · wildcard.example.com');
    await expect(history).toContainText('edited an article of this client · Reboot order');
  });

  test('files an article in a folder, reviews it on schedule, and keeps it a draft', async ({
    page,
  }, testInfo) => {
    const clientName = `Docs ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createClient(page, clientName);
    await openPart(page, 'Documents');

    // A new article, filed in a folder.
    await page
      .getByRole('region', { name: 'Articles' })
      .getByRole('button', { name: 'New article' })
      .click();
    await page.getByLabel('Title').fill('Gate runbook');
    await page.getByLabel('Folder').fill('Runbooks');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // Saved, the page reads the article back instead of the form.
    await expect(page.getByRole('heading', { level: 1, name: 'Gate runbook' })).toBeVisible();
    await expect(page.getByText('Nothing written yet.')).toBeVisible();

    // Its review date, already past: the page says it is overdue.
    const review = page.getByRole('region', { name: 'Review' });
    await review.getByRole('button', { name: 'Set review date' }).click();
    const dating = page.getByRole('dialog', { name: 'Set review date' });
    await dating.getByLabel('Review by').fill(day(-3));
    await dating.getByRole('button', { name: 'Set review date' }).click();
    await expect(dating).toBeHidden();
    await expect(review).toContainText('Review overdue');
    await expectAccessible(page);

    // Read through and marked reviewed: who, when, the note, and back on schedule.
    await review.getByRole('button', { name: 'Mark reviewed' }).click();
    const marking = page.getByRole('dialog', { name: 'Mark reviewed' });
    await expect(marking.getByLabel('Next review by')).not.toHaveValue('');
    await marking.getByLabel('Note').fill('Checked the gate code');
    await marking.getByRole('button', { name: 'Mark reviewed' }).click();
    await expect(marking).toBeHidden();
    await expect(review.getByRole('list', { name: 'Reviews' })).toContainText(
      'Checked the gate code',
    );
    await expect(review).toContainText('Up to date');

    // Kept a draft: the page says who can read it, and links it to nothing.
    await page.getByRole('button', { name: 'Edit article' }).click();
    await page.getByLabel('Draft: only you and the managers can see it').check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByText('Only you and the managers can see it until it is published.'),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Relationships' })).toContainText(
      'A draft is linked to nothing',
    );
    await expectAccessible(page);

    // The Articles list files it under its folder, with the count, marked a draft.
    await page.getByRole('link', { name: `Back to ${clientName}`, exact: true }).click();
    const docs = page.getByRole('region', { name: 'Articles' });
    await expect(docs.getByRole('heading', { level: 3, name: 'Runbooks 1' })).toBeVisible();
    const folder = docs.getByRole('list', { name: 'Runbooks' });
    await expect(folder.getByRole('link', { name: 'Gate runbook' })).toBeVisible();
    await expect(folder).toContainText('Draft');

    const history = await openHistory(page);
    await expect(history).toContainText('reviewed an article of this client · Gate runbook');
  });
});
