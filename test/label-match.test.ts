// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { LabelMatch } from '../shared/label-match.ts';
import type { Item } from '../shared/schemas/item.ts';

// Reading a label against the real Worker: the text OCR read off a sticker
// finds the record it names by serial, MAC, short ID, or cable ID, tolerating
// the characters OCR confuses; the property the technician is in is asked
// first, a tie is a pick list, and a limited account sees only its own client.

const USER_PASSWORD = 'label match phrase 1';
const SURE = 95;

let api: ApiClient;
let site: Site;
let other: Site;
let core: Item;

async function read(
  text: string,
  at: string | null = null,
  client: ApiClient = api,
): Promise<LabelMatch[]> {
  const query = new URLSearchParams({ q: text, confidence: String(SURE) });
  if (at !== null) {
    query.set('at', at);
  }
  const { matches } = await client<{ matches: LabelMatch[] }>(
    `/api/label-match?${query.toString()}`,
  );
  return matches;
}

async function addDevice(siteOf: Site, json: Record<string, unknown>): Promise<Item> {
  const { item } = await api<{ item: Item }>(
    `/api/racks/${siteOf.rack}/items`,
    {
      method: 'POST',
      json: {
        type: 'switch',
        name: '',
        make: '',
        model: '',
        serial: '',
        ipAddress: '',
        macAddress: '',
        firmware: '',
        locationNote: '',
        details: {},
        extras: [],
        ...json,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return item;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Label Co', property: 'Clinic', item: 'Old switch' });
  other = await createSite(api, {
    client: 'Other Label Co',
    property: 'Depot',
    item: 'Their switch',
  });
  core = await addDevice(site, {
    name: 'Core switch',
    serial: 'FDO2134X0AB',
    macAddress: 'aa:bb:cc:00:00:01',
    extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'Mgmt' }],
  });
  // The same serial at another client: only the property in hand decides.
  await addDevice(other, { name: 'Twin switch', serial: 'FDO2134X0AB' });
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-07',
        cableId: 'CBL-0007',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: null,
        toNode: { type: 'item', id: core.id, port: null },
      },
    },
    HTTP_STATUS.CREATED,
  );
});

describe('GET /api/label-match', () => {
  it('finds a device by a misread serial in the property in hand, with where it is', async () => {
    const [match, ...rest] = await read('Cisco Systems\nS/N: FD02134XOAB', `rack:${site.rack}`);
    expect(rest).toEqual([]);
    expect(match).toMatchObject({
      candidate: { id: core.id, name: 'Core switch', path: 'Label Co › Clinic › Closet › Rack A' },
      field: 'serial',
      value: 'FDO2134X0AB',
      strength: 'skeleton',
      tier: 'property',
    });
  });

  it('lists both devices with the same serial when the reader stands nowhere, rather than guess', async () => {
    const matches = await read('S/N FDO2134X0AB');
    expect(matches.map((match) => match.candidate.name).toSorted()).toEqual([
      'Core switch',
      'Twin switch',
    ]);
    expect(new Set(matches.map((match) => match.tier))).toEqual(new Set(['all']));
  });

  it('finds a device by any of its MACs, a run by its cable ID with its far end, and nothing for noise', async () => {
    const [byMac] = await read('MAC AABB.CCOO.OOO2', `property:${site.property}`);
    expect(byMac).toMatchObject({
      candidate: { id: core.id },
      field: 'mac',
      value: 'aa:bb:cc:00:00:02',
    });
    const [byCable] = await read('C8L 7', `item:${core.id}`);
    expect(byCable).toMatchObject({
      candidate: { type: 'drop', name: 'D-07', detail: '→ Core switch' },
      field: 'cableId',
      value: 'CBL-0007',
    });
    expect(await read('Made in Taiwan', `property:${site.property}`)).toEqual([]);
  });

  it('keeps a limited account to its own client, needs a session, and refuses an empty reading', async () => {
    const user = await addAccount(api, 'label-scoped', USER_PASSWORD);
    await api(`/api/users/${user.id}`, { method: 'PATCH', json: { clientScope: other.client } });
    const scoped = apiClient(await signInAs(user.username, USER_PASSWORD));
    const theirs = await read('S/N FDO2134X0AB', null, scoped);
    expect(theirs.map((match) => match.candidate.name)).toEqual(['Twin switch']);
    expect(await read('MAC aa:bb:cc:00:00:02', null, scoped)).toEqual([]);

    const anonymous = await call('/api/label-match?q=FDO2134X0AB&confidence=90');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await api('/api/label-match?q=%20&confidence=90', {}, HTTP_STATUS.BAD_REQUEST);
    await api('/api/label-match?q=FDO2134X0AB&confidence=101', {}, HTTP_STATUS.BAD_REQUEST);
  });
});
