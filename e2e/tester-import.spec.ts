// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { LINKWARE_CSV } from '../src/import/fixtures/tester.ts';
import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, localClock, openHistory, openMoreActions } from './ui.ts';

// A certification job's results: the runs are on the map, the tester's LinkWare
// export is pasted into the property's import, the check says which rows match
// a run and which do not before anything is written, and the recorded readings
// show on the run with the tester's own time.

const RUNS_CSV = [
  'Label,Room,Cable ID',
  'Desk 1,Server closet,CBL-0001',
  'Desk 2,Server closet,CBL-0002',
].join('\n');

test.describe('importing tester results', () => {
  test('checks a LinkWare export against the runs, records the matches, and shows them on the run', async ({
    page,
  }, testInfo) => {
    const clientName = `Tester ${testInfo.project.name} ${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, clientName);
    await page.getByRole('link', { name: 'Clinic', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();

    // The runs first, from a spreadsheet of their own. Import is one of the
    // property's secondary actions, behind its More button.
    const more = await openMoreActions(page);
    await more.getByRole('link', { name: 'Import' }).click();
    await page.getByLabel('What the file holds').selectOption('drops');
    await page.getByLabel("Or paste the file's contents").fill(RUNS_CSV);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Import 2 rows' }).click();
    await expect(
      page.getByRole('heading', { name: '2 of 2 rows added as cable runs' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Import another file' }).click();

    // Then the tester's file: it maps itself and is checked before anything is written.
    await page.getByLabel('What the file holds').selectOption('readings');
    await page.getByLabel("Or paste the file's contents").fill(LINKWARE_CSV);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Main S/N')).toHaveValue('testerSerial');
    await expect(page.getByLabel('Dates in the file')).toHaveValue('mdy');
    await page.getByRole('button', { name: 'Check 4 rows' }).click();
    const toRecord = page.getByRole('region', { name: 'To record' });
    await expect(toRecord).toContainText('CBL-0001 · Desk 1');
    await expect(toRecord).toContainText('CBL-0002 · Desk 2 — Fail · 2026-10-01 14:05:40');
    const notRecorded = page.getByRole('region', { name: 'Not recorded' });
    await expect(notRecorded).toContainText('No run with cable ID "CBL-0003" in this property');
    await expect(notRecorded).toContainText('No run with cable ID "CBL-0099" in this property');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Record 2 readings' }).click();
    await expect(
      page.getByRole('heading', { name: '2 of 4 rows added as tester results' }),
    ).toBeVisible();

    // The run shows the reading with the tester's clock, its verdict rolled up, and the history.
    await page.getByRole('link', { name: 'Open Clinic' }).click();
    await main.getByRole('link', { name: 'Server closet' }).click();
    await main
      .getByRole('link', { name: /Desk 2/u })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Desk 2' })).toBeVisible();
    const readings = page.getByRole('region', { name: /Test readings/u });
    // On the run's page the tester's clock reads as the locale writes a moment;
    // the Worker's lines above and below keep the ISO form.
    await expect(readings).toContainText(await localClock(page, '2026-10-01T14:05'));
    await expect(readings).toContainText('Fail');
    const history = await openHistory(page);
    await expect(history).toContainText('1 tester reading imported: Fail on 2026-10-01 14:05:40');
    await expectAccessible(page);
  });
});
