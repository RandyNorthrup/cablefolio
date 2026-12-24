// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, DEVICE, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { ItemPreset, PresetLibrary } from '../shared/schemas/item-preset.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { ResourcePage } from '../shared/schemas/resources.ts';

// End of support on the model against the real Worker. A preset records the
// vendor's end of sale and end of support for a make and model; every device of
// that make and model goes by the model's support end unless it has one of its
// own, and the dashboard count, the attention list, the Resources table, and
// the report all read that one effective date.

let cookie = '';
let api: ApiClient;
let site: Site;

const MODEL_SALE_ENDED = '2023-06-30';
const MODEL_SUPPORT_ENDED = '2024-06-30';
/** A second preset of the same model, spelled differently, with a later date: the earlier wins. */
const VARIANT_SUPPORT_ENDS = '2025-01-01';
const FAR_FUTURE = '2099-01-01';
const OWN_LATER = '2099-12-31';
const OWN_PAST = '2020-01-01';

const devices: Record<string, Item> = {};

async function savePreset(body: Record<string, unknown>): Promise<ItemPreset> {
  const { preset } = await api<{ preset: ItemPreset }>(
    '/api/presets',
    { method: 'POST', json: { units: 1, details: {}, extras: [], ...body } },
    HTTP_STATUS.CREATED,
  );
  return preset;
}

async function addDevice(fields: Record<string, unknown>): Promise<Item> {
  const { item } = await api<{ item: Item }>(
    `/api/rooms/${site.room}/items`,
    { method: 'POST', json: { ...DEVICE, type: 'switch', details: {}, ...fields } },
    HTTP_STATUS.CREATED,
  );
  return item;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Lifecycle Co', property: 'Lifecycle HQ' });
  await savePreset({
    name: 'USW-24 PoE',
    type: 'switch',
    make: 'Ubiquiti',
    model: 'USW-24-PoE',
    saleEnds: MODEL_SALE_ENDED,
    supportEnds: MODEL_SUPPORT_ENDED,
  });
  await savePreset({
    name: 'USW-24 PoE (spare stock)',
    type: 'switch',
    make: '  ubiquiti ',
    model: 'USW-24-POE',
    supportEnds: VARIANT_SUPPORT_ENDS,
  });
  await savePreset({
    name: 'U7 Pro',
    type: 'access_point',
    make: 'Ubiquiti',
    model: 'U7-Pro',
    supportEnds: FAR_FUTURE,
  });
  // The same model typed by hand in another case, with no date of its own.
  devices['inherits'] = await addDevice({
    name: 'Inherits',
    make: 'UBIQUITI',
    model: 'usw-24-poe',
  });
  // The same model with a support contract that runs past the vendor's date.
  devices['ownLater'] = await addDevice({
    name: 'Own later',
    make: 'Ubiquiti',
    model: 'USW-24-PoE',
    supportEnds: OWN_LATER,
  });
  // A model nobody has dated, with an own date already past.
  devices['ownPast'] = await addDevice({
    name: 'Own past',
    make: 'Other',
    model: 'X1',
    supportEnds: OWN_PAST,
  });
  devices['futureModel'] = await addDevice({
    name: 'Future model',
    type: 'access_point',
    make: 'Ubiquiti',
    model: 'U7-Pro',
  });
  const retired = await addDevice({ name: 'Retired', make: 'Ubiquiti', model: 'USW-24-PoE' });
  await api(`/api/items/${retired.id}`, { method: 'PATCH', json: { status: 'retired' } });
});

describe('end of support on the model', () => {
  it('keeps a model’s end of sale and end of support on its preset, and refuses a bad date', async () => {
    const { presets } = await api<{ presets: ItemPreset[] }>('/api/presets');
    expect(presets.find((preset) => preset.name === 'USW-24 PoE')).toMatchObject({
      saleEnds: MODEL_SALE_ENDED,
      supportEnds: MODEL_SUPPORT_ENDED,
    });
    expect(presets.find((preset) => preset.name === 'U7 Pro')).toMatchObject({
      saleEnds: null,
      supportEnds: FAR_FUTURE,
    });
    const target = presets.find((preset) => preset.name === 'U7 Pro');
    const { preset: changed } = await api<{ preset: ItemPreset }>(
      `/api/presets/${target?.id ?? ''}`,
      {
        method: 'PATCH',
        json: { saleEnds: '2098-01-01' },
      },
    );
    expect(changed).toMatchObject({ saleEnds: '2098-01-01', supportEnds: FAR_FUTURE });
    const refused = await api<{ error: string; issues: { path: string }[] }>(
      '/api/presets',
      {
        method: 'POST',
        json: {
          name: 'Bad date',
          type: 'switch',
          make: 'A',
          model: 'B',
          supportEnds: '31/12/2030',
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.error).toBe(API_ERROR.VALIDATION);
    expect(refused.issues.map((issue) => issue.path)).toEqual(['supportEnds']);
  });

  it('counts a device past its model’s support end, unless its own date runs later', async () => {
    const overview = await api<Overview>('/api/overview');
    // "Inherits" (the model's date, matched whatever the case and spacing) and
    // "Own past" (its own); never "Own later", the AP, or the retired switch.
    expect(overview.gaps.pastSupportEnd).toBe(2);
  });

  it('lists each device with whose date it went past', async () => {
    const attention = await api<Attention>('/api/attention');
    expect(attention.pastSupportEnd.total).toBe(2);
    expect(attention.pastSupportEnd.rows.map((row) => `${row.name}: ${row.detail}`)).toEqual([
      `Own past: Switch · support ended ${OWN_PAST}`,
      // The earlier of the two presets' dates for the one model.
      `Inherits: Switch · model support ended ${MODEL_SUPPORT_ENDED}`,
    ]);
    expect(attention.pastSupportEnd.rows.map((row) => row.name)).not.toContain('Own later');
  });

  it('shows the effective support end in the Resources devices table', async () => {
    const result = await api<ResourcePage>('/api/resources/devices?size=100');
    const byName = new Map(result.rows.map((row) => [row.cells['name'], row.cells['supportEnds']]));
    expect(byName.get('Inherits')).toBe(`${MODEL_SUPPORT_ENDED} (model)`);
    expect(byName.get('Own later')).toBe(OWN_LATER);
    expect(byName.get('Own past')).toBe(OWN_PAST);
    expect(byName.get('Future model')).toBe(`${FAR_FUTURE} (model)`);
    // The site's own switch has no make or model, so no model dates it.
    expect(byName.get('Core switch')).toBe('');
  });

  it('prints the effective support end and the model’s end of sale in the report', async () => {
    const response = await call(`/api/properties/${site.property}/report`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const html = await response.text();
    expect(html).toContain(
      `<dt>Support ends</dt><dd><span class="nobr">${MODEL_SUPPORT_ENDED}</span> (model)</dd>`,
    );
    expect(html).toContain(`<dt>Support ends</dt><dd><span class="nobr">${OWN_LATER}</span></dd>`);
    expect(html).toContain(
      `<dt>End of sale</dt><dd><span class="nobr">${MODEL_SALE_ENDED}</span></dd>`,
    );
    expect(html).not.toContain(`<dd><span class="nobr">${OWN_LATER}</span> (model)</dd>`);
  });

  it('leaves a device’s own support end behind when it is saved as a preset', async () => {
    const own = devices['ownLater'];
    const { preset } = await api<{ preset: ItemPreset }>(
      `/api/items/${own?.id ?? ''}/preset`,
      { method: 'POST', json: { name: 'From the device' } },
      HTTP_STATUS.CREATED,
    );
    expect(preset).toMatchObject({ make: 'Ubiquiti', saleEnds: null, supportEnds: null });
    expect(preset.supportEnds).not.toBe(OWN_LATER);
  });

  it('carries the model dates in the preset library', async () => {
    const library = await api<PresetLibrary>('/api/presets/library.json');
    expect(library.presets.find((preset) => preset.name === 'USW-24 PoE')).toMatchObject({
      saleEnds: MODEL_SALE_ENDED,
      supportEnds: MODEL_SUPPORT_ENDED,
    });
  });
});
