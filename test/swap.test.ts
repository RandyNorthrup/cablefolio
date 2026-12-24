// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { addItem, createSite, listLinks, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Room } from '../shared/schemas/room.ts';

// Changing a device (fewer ports, another type, a swap for other hardware)
// keeps the links on the ports that remain and drops only the rest; a run
// landed on a port the device no longer has lets go of that end.

let api: ApiClient;
let site: Site;
let core: Item;
let ap: Item;
let camera: Item;
let office: Room;

async function links(): Promise<Connection[]> {
  return await listLinks(api, site.client);
}

async function link(port: number, other: Item): Promise<void> {
  await api(
    `/api/clients/${site.client}/connections`,
    {
      method: 'POST',
      json: {
        a: { itemId: core.id, port },
        b: { itemId: other.id, port: null },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Swap Co', property: 'Annex', room: 'Closet' });
  core = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'Core', { portCount: 24 });
  ap = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP', {});
  camera = await addItem(api, `/api/rooms/${site.room}`, 'camera', 'Cam', {});
  ({ room: office } = await api<{ room: Room }>(
    `/api/properties/${site.property}/rooms`,
    { method: 'POST', json: { name: 'Office', floor: '' } },
    HTTP_STATUS.CREATED,
  ));
});

describe('changing a device', () => {
  it('keeps the links on the ports that remain and drops only the rest', async () => {
    await link(2, ap);
    await link(20, camera);
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${office.id}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-12',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: core.id, port: 12 },
          toNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(await links()).toHaveLength(2);

    const { item, brokenLinks } = await api<{ item: Item; brokenLinks: number }>(
      `/api/items/${core.id}`,
      { method: 'PATCH', json: { details: { portCount: 8 } } },
    );
    expect(item.details['portCount']).toBe(8);
    expect(brokenLinks).toBe(1);
    const kept = await links();
    expect(kept.map((entry) => entry.a.port)).toEqual([2]);
    // The run on port 12 lets go of the switch
    const { drop: after } = await api<{ drop: CableDrop }>(`/api/drops/${drop.id}`);
    expect(after.fromNode).toBeNull();
    const { changes } = await api<{ changes: Change[] }>(`/api/items/${core.id}/history`);
    expect(changes.map((change) => `${change.action}: ${change.summary}`)).toContain(
      'unlinked: Port 20 ↔ Cam over ethernet cable (Core changed)',
    );
    const dropHistory = await api<{ changes: Change[] }>(`/api/drops/${drop.id}/history`);
    expect(dropHistory.changes.map((change) => change.summary)).toContain(
      'Comes from cleared: Core no longer has that port',
    );
  });

  it('swapping to a device of another type drops the links it cannot carry', async () => {
    const { brokenLinks } = await api<{ item: Item; brokenLinks: number }>(
      `/api/items/${core.id}`,
      { method: 'PATCH', json: { type: 'camera', details: {}, make: '', model: '', serial: '' } },
    );
    expect(brokenLinks).toBe(1);
    expect(await links()).toEqual([]);
  });

  it('reports no broken links when nothing changed that matters', async () => {
    const { brokenLinks } = await api<{ item: Item; brokenLinks: number }>(`/api/items/${ap.id}`, {
      method: 'PATCH',
      json: { name: 'AP Lobby' },
    });
    expect(brokenLinks).toBe(0);
  });
});
