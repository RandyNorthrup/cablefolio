// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readAppName } from '../scripts/vite-app-name.ts';
import { openSettingsSection, signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import {
  addRackSwitch,
  addViaSection,
  createRoom,
  expectAccessible,
  followCrumb,
  headerFact,
  localDay,
  openMoreActions,
  openNewRack,
  rowList,
} from './ui.ts';

/** The deployment's name, as wrangler.jsonc sets it and the app shows it. */
const APP_NAME = readAppName();

// Device model presets: a switch typed once is saved as a preset, the next
// switch is started from it and arrives with its ports, and the preset can
// be found and tidied on the settings page.

test.describe('device presets', () => {
  test('saves a device as a preset, adds the next one from it, and lists it in settings', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const presetName = `USW-24 ${suffix}`;
    await signIn(page);
    const main = page.getByRole('main');
    await createRoom(page, `Models ${suffix}`);
    await openNewRack(page, 'Rack 1', '12');

    // A switch typed out in full, then saved as the model it is.
    await addRackSwitch(page, 'Core', '24');
    await rowList(page, 'Mounted devices').getByRole('link', { name: /Core/u }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Core' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit switch' }).click();
    const edit = page.getByRole('form', { name: 'Save device' });
    await edit.getByLabel('Make').fill('Ubiquiti');
    await edit.getByLabel('Model').fill('USW-24-PoE');
    await edit.getByRole('button', { name: 'Save device' }).click();
    await expect(edit).toBeHidden();

    await openMoreActions(page);
    await page.getByRole('button', { name: 'Save as preset' }).click();
    const sheet = page.getByRole('dialog', { name: 'Save as preset' });
    await expect(sheet).toContainText('serial number');
    await sheet.getByLabel('Preset name').fill(presetName);
    await expectAccessible(page);
    await sheet.getByRole('button', { name: 'Save preset' }).click();
    await expect(sheet).toBeHidden();

    // The next switch starts from the preset and arrives with its ports.
    await followCrumb(page, 'Rack 1');
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Start from preset').selectOption({ label: presetName });
      await expect(form.getByLabel('Make')).toHaveValue('Ubiquiti');
      await expect(form.getByLabel('Model')).toHaveValue('USW-24-PoE');
      await expect(form.getByLabel('Port count', { exact: true })).toHaveValue('24');
      await form.getByLabel('Name').fill('Access switch');
    });
    await rowList(page, 'Mounted devices')
      .getByRole('link', { name: /Access switch/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Access switch' })).toBeVisible();
    await expect(headerFact(page, 'Ports in use')).toHaveText('0 of 24');
    await expect(main.getByText('Ubiquiti')).toBeVisible();

    // The settings page lists it, and it can be taken away again.
    await openSettingsSection(page, 'Presets');
    await expect(page.getByRole('heading', { level: 1, name: 'Presets' })).toBeVisible();
    const presets = page.getByRole('list', { name: 'Device presets' });
    await expect(presets).toContainText(presetName);
    await expect(presets).toContainText('Switch · Ubiquiti USW-24-PoE · 1U');
    await expectAccessible(page);

    await page.getByRole('button', { name: `Remove ${presetName}` }).click();
    const confirm = page.getByRole('dialog', { name: 'Remove preset' });
    await confirm.getByRole('button', { name: 'Remove' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByRole('button', { name: `Remove ${presetName}` })).toBeHidden();
  });

  test('dates a model on its preset, and a device of that model goes by it', async ({
    page,
  }, testInfo) => {
    const suffix = `${testInfo.project.name}-${String(Date.now())}`;
    const make = `Vendor ${suffix}`;
    await signIn(page);

    // The model's vendor dates, typed once on its preset.
    await page.goto('/presets');
    await expect(page.getByRole('heading', { level: 1, name: 'Presets' })).toBeVisible();
    await addViaSection(page, 'Add preset', async (form) => {
      await form.getByLabel('Preset name').fill(`EOL AP ${suffix}`);
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Make').fill(make);
      await form.getByLabel('Model', { exact: true }).fill('AP-1');
      await form.getByLabel('End of sale').fill('2019-06-30');
      await form.getByLabel('End of support').fill('2020-01-31');
    });
    const presets = page.getByRole('list', { name: 'Device presets' });
    // The model's dates read as the locale writes a day, as its devices' do.
    await expect(presets).toContainText(`End of sale ${await localDay(page, '2019-06-30')}`);
    await expect(presets).toContainText(`Support ends ${await localDay(page, '2020-01-31')}`);
    await expectAccessible(page);

    // A device of that model typed by hand, in another case, with no date of its own.
    // The map starts from the client list, so back home from the presets first.
    await page.getByRole('banner').getByRole('link', { name: APP_NAME }).click();
    await createRoom(page, `Lifecycle ${suffix}`);
    await addViaSection(page, 'Add device', async (form) => {
      await form.getByLabel('Type', { exact: true }).selectOption('access_point');
      await form.getByLabel('Name').fill('Lobby AP');
      await form.getByLabel('Make').fill(make.toUpperCase());
      await form.getByLabel('Model', { exact: true }).fill('ap-1');
    });
    await page
      .getByRole('main')
      .getByRole('link', { name: /Lobby AP/u })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Lobby AP' })).toBeVisible();
    // A device's dates read as the browser's locale writes them.
    await expect(headerFact(page, 'Support ends')).toHaveText(
      `${await localDay(page, '2020-01-31')} (model)`,
    );
    await expect(headerFact(page, 'Model end of sale')).toHaveText(
      await localDay(page, '2019-06-30'),
    );
    await expectAccessible(page);
  });
});
