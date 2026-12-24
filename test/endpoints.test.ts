// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { addItem, createPanelSite, DEVICE, listLinks, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Room } from '../shared/schemas/room.ts';

// Endpoints (computers, phones, printers) and wall-mount patch panels: the
// panel hangs in a room rather than a rack, still takes a run on a numbered
// port, and a run to an endpoint links it like any other device.

let api: ApiClient;
let site: Site;
let office: Room;
let wallPanel: Item;

beforeAll(async () => {
  api = apiClient(await login());
  const built = await createPanelSite(api, {
    client: 'Endpoints Co',
    property: 'Branch',
    room: 'Closet',
  });
  ({ site, office } = built);
});

describe('a wall-mount patch panel', () => {
  it('can be placed in a room, unlike a rack patch panel', async () => {
    wallPanel = await addItem(api, `/api/rooms/${office.id}`, 'wall_patch_panel', 'Wall panel', {
      portCount: 6,
    });
    expect(wallPanel.roomId).toBe(office.id);
    const refused = await api<{ message: string }>(
      `/api/rooms/${office.id}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'patch_panel', name: 'Racked', details: { portCount: 6 } },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(refused.message).toContain('can only be placed in a rack');
  });

  it('takes a run on one of its ports and links the device at the other end', async () => {
    const printer = await addItem(api, `/api/rooms/${site.room}`, 'printer', 'Front desk printer', {
      printerKind: 'Multifunction',
      color: true,
    });
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'W-01',
          lengthValue: 20,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: { type: 'item', id: wallPanel.id, port: 3 },
          toNode: { type: 'item', id: printer.id, port: null },
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(drop.fromNode).toEqual({ type: 'item', id: wallPanel.id, port: 3 });
    const links = await listLinks(api, site.client);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      a: { itemId: wallPanel.id, port: 3 },
      b: { itemId: printer.id, port: null },
      dropId: drop.id,
    });
    const tooHigh = await api<{ message: string }>(
      `/api/drops/${drop.id}`,
      { method: 'PATCH', json: { fromNode: { type: 'item', id: wallPanel.id, port: 7 } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(tooHigh.message).toContain('has only 6 ports');
  });
});

describe('endpoints', () => {
  it('keep their own details and reject another type’s', async () => {
    const laptop = await addItem(api, `/api/rooms/${office.id}`, 'computer', 'Laptop 1', {
      formFactor: 'Laptop',
      os: 'Windows 11',
      assignedTo: 'Front desk',
      connection: 'Wi-Fi',
    });
    expect(laptop.details).toEqual({
      formFactor: 'Laptop',
      os: 'Windows 11',
      assignedTo: 'Front desk',
      connection: 'Wi-Fi',
    });
    const phone = await addItem(api, `/api/rooms/${office.id}`, 'phone', 'Desk phone', {
      extension: '101',
      pbx: 'pbx.example.com',
      poe: true,
    });
    expect(phone.details).toMatchObject({ extension: '101', poe: true });
    const wrong = await api<{ message: string }>(
      `/api/rooms/${office.id}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'phone', name: 'Odd', details: { portCount: 24 } },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(wrong.message).toContain('Details do not match a phone');
  });

  it('are named after their type when saved without a name', async () => {
    const { item } = await api<{ item: Item }>(
      `/api/rooms/${office.id}/items`,
      { method: 'POST', json: { ...DEVICE, type: 'printer', name: '', details: {} } },
      HTTP_STATUS.CREATED,
    );
    expect(item.name).toBe('Printer 1');
  });
});
