// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addPatchPanel,
  addRoomToProperty,
  addRunFromPanel,
  addViaSection,
  backTo,
  closetPanelAndRoomAp,
  createRoom,
  expectAccessible,
  followCrumb,
  headerFact,
  localDay,
  mapPeek,
  openHistory,
  openMoreActions,
  openNewRack,
  openPart,
  openPortsTable,
  rowList,
  rowsIn,
} from './ui.ts';

// A cable run with a device at both ends is a link: it appears on the
// device's page and the panel's ports screen without linking by hand, and
// the map opens the run itself.

/** A page reached by navigation refetches the whole client first; slow under a full parallel run. */
const SLOW_PAGE_MS = 15_000;

test.describe('runs that link', () => {
  test('a run from a panel port to a device links them, and the map opens the run', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const clientName = `Runs ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');

    // Closet: a rack with a patch panel. Office: an access point, and a run
    // from panel port 1 that reaches it.
    await closetPanelAndRoomAp(page, clientName, 'Office');
    await addRunFromPanel(page, {
      label: 'D-01',
      port: '1',
      length: '45',
      goesTo: 'Access point: AP Front (Office)',
    });

    // The link exists without anyone linking by hand
    await main.getByRole('link', { name: /AP Front/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'AP Front' })).toBeVisible();
    await openPart(page, 'Connections');
    const links = page.getByRole('list', { name: 'Links' });
    await expect(links).toContainText('Panel A');
    await expect(links).toContainText('D-01');
    await expectAccessible(page);

    // The panel's ports screen shows the run at the rear of port 1
    await links.getByRole('link', { name: 'Panel A' }).click();
    const table = await openPortsTable(page);
    await expect(table.getByRole('row').nth(1)).toContainText('Rear: AP Front via D-01');

    // The map draws the run and opens it
    await followCrumb(page, clientName);
    await page.getByRole('link', { name: 'Topology map' }).click();
    const map = page.getByRole('group', { name: /^Topology of Runs / });
    await expect(map).toBeVisible();
    // On the run's words: the middle of the link's box sits between the line
    // and its words, under the bus, over the room's box, and a vertical line
    // has no width to click by.
    await map
      .getByRole('link', { name: /^Run .*D-01 45 ft/u })
      .locator('text')
      .first()
      .click();
    // The run's panel opens on the map — beside it on a desktop, over it on a
    // phone; its facts, then the way to the run's page.
    const peek = mapPeek(page, 'D-01');
    await expect(peek).toBeVisible();
    await expect(peek).toContainText('D-01');
    await expect(peek.getByText('Goes to').locator('..')).toContainText('AP Front');
    await peek.getByRole('link', { name: 'Open run' }).click();
    // The drop page refetches everything after the navigation; give it room under a full run
    await expect(page.getByRole('heading', { level: 1, name: 'D-01' })).toBeVisible({
      timeout: SLOW_PAGE_MS,
    });
    await expect(main.getByText('AP Front', { exact: true }).first()).toBeVisible();

    // A tester reading rolls up onto the run; the run's form then shows the
    // verdict rather than offering it, and the panel's schedule reads
    // the same verdict off the run.
    await addViaSection(page, 'Record a reading', async (form) => {
      await form.getByLabel('Tested on').fill('2026-09-01');
      await form.getByLabel('Result').selectOption('marginal');
    });
    // The run's test day reads as the locale writes a day.
    const tested = await localDay(page, '2026-09-01');
    await expect(headerFact(page, 'Test')).toHaveText(`Tested ${tested} · Marginal`);
    await page.getByRole('button', { name: 'Edit cable run' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit cable run' });
    await expect(edit.getByRole('group', { name: 'Test' })).toContainText(
      `Verdict from the latest of 1 tester reading: Tested ${tested} · Marginal.`,
    );
    await expect(edit.getByLabel('Tested on')).toHaveCount(0);
    await edit.getByRole('button', { name: 'Cancel' }).click();
    await backTo(page, 'Clinic');
    await main.getByRole('link', { name: 'Server closet' }).click();
    await main.getByRole('link', { name: /Rack 1/u }).click();
    await rowList(page, 'Mounted devices')
      .getByRole('link', { name: /Panel A/u })
      .click();
    await openPart(page, 'Connections');
    await expect(page.getByRole('table', { name: 'Patch schedule for Panel A' })).toContainText(
      'Marginal',
    );
  });

  test('a run gets a cable ID, records a reading, and joins a pathway', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Cabling ${suffix}`);

    // A run with the cable ID left blank is given one from the property's
    // running sequence.
    await addViaSection(page, 'Add cable run', async (form) => {
      await form.getByLabel('Label').fill('D-01');
      await form.getByLabel('Length', { exact: true }).fill('30');
    });
    await main.getByRole('link', { name: /D-01/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'D-01' })).toBeVisible();
    await expect(main.getByText('Cable ID').locator('..')).toContainText('CBL-0001');

    // A tester reading is recorded and rolls up onto the run.
    await addViaSection(page, 'Record a reading', async (form) => {
      await form.getByLabel('Tested on').fill('2026-09-01');
      await form.getByLabel('Result').selectOption('marginal');
    });
    await expect(page.getByRole('list', { name: 'Tester readings' })).toContainText('Marginal');
    await expectAccessible(page);

    // A reading typed in, and one removed, each leave a line in the run's
    // history naming the verdict, the day, and the tester.
    await addViaSection(page, 'Record a reading', async (form) => {
      await form.getByLabel('Tested on').fill('2026-09-02');
      await form.getByLabel('Result').selectOption('fail');
    });
    const readings = page.getByRole('list', { name: 'Tester readings' });
    const second = await localDay(page, '2026-09-02');
    await readings
      .getByRole('listitem')
      .filter({ hasText: second })
      .getByRole('button', { name: 'Remove' })
      .click();
    await page
      .getByRole('dialog', { name: `Remove the reading from ${second}?` })
      .getByRole('button', { name: 'Remove', exact: true })
      .click();
    await expect(readings.getByRole('listitem')).toHaveCount(1);
    const history = await openHistory(page);
    await expect(history).toContainText(
      'recorded a tester reading on this cable run · Marginal · 2026-09-01 · no tester named',
    );
    await expect(history).toContainText(
      'removed a tester reading from this cable run · Fail · 2026-09-02 · no tester named',
    );
    await expectAccessible(page);

    // A pathway holds the run, and its fill shows against its capacity.
    await followCrumb(page, /Clinic/u);
    await openMoreActions(page);
    await page.getByRole('link', { name: 'Pathways' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /Pathways for Clinic/u }),
    ).toBeVisible();
    await addViaSection(page, 'Add pathway', async (form) => {
      await form.getByLabel('Name').fill('Riser A');
      await form.getByLabel('Capacity (cables)').fill('1');
    });
    // The pathway's add row is a toolbar named for it; the picker in it keeps its own label.
    const adding = page.getByRole('group', { name: 'Add a run to Riser A' });
    await adding
      .getByRole('combobox', { name: 'Add a run' })
      .selectOption({ label: 'CBL-0001 · D-01' });
    await adding.getByRole('button', { name: 'Add', exact: true }).click();
    const pathways = page.getByRole('list', { name: 'Pathways' });
    await expect(pathways).toContainText('CBL-0001 · D-01');
    await expect(pathways).toContainText('1 of 1 cable');
    await expectAccessible(page);
  });

  test('runs from a pattern land on successive panel ports', async ({ page }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Batch ${suffix}`);
    await openNewRack(page, 'Rack 1', '12');
    await addPatchPanel(page, 'Panel A', '24');
    await addRoomToProperty(page, 'Office');
    await main.getByRole('link', { name: 'Office' }).click();

    await page.getByRole('button', { name: 'Add runs from a pattern' }).click();
    const form = page.getByRole('form', { name: 'Add runs' });
    await form.getByLabel('Label pattern').fill('PP1-{port}');
    await form.getByRole('textbox', { name: 'How many' }).fill('3');
    await form.getByLabel('Comes from').selectOption({ label: 'Device: Panel A (Rack 1)' });
    await form.getByLabel('First run lands on port').selectOption('5');
    await expect(form.getByTestId('batch-preview')).toHaveText('Makes PP1-05, PP1-06, PP1-07');
    await form.getByRole('button', { name: 'Add runs' }).click();
    await expect(form).toBeHidden();

    const drops = rowList(page, 'Cable runs');
    await expect(rowsIn(drops)).toHaveCount(3);
    await expect(drops).toContainText('PP1-05');
    await expect(drops).toContainText('PP1-07');
    await expectAccessible(page);

    // The same labels again, counted rather than by port, are refused: they are taken.
    await page.getByRole('button', { name: 'Add runs from a pattern' }).click();
    const again = page.getByRole('form', { name: 'Add runs' });
    await again.getByLabel('Label pattern').fill('PP1-{n}');
    await again.getByLabel('Start at').fill('5');
    await again.getByRole('textbox', { name: 'How many' }).fill('3');
    await expect(again.getByTestId('batch-preview')).toHaveText('Makes PP1-05, PP1-06, PP1-07');
    await again.getByRole('button', { name: 'Add runs' }).click();
    await expect(again.getByRole('alert')).toContainText('already exists');
  });
});
