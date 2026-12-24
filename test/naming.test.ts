// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HTTP_STATUS, DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { DEFAULT_NAMING_SCHEME, identifierPath, type NamingScheme } from '../shared/naming.ts';
import { itemInputSchema } from '../shared/schemas/item.ts';
import { itemFixture } from '../shared/test-fixtures.ts';
import { getNamingScheme, savedIdentifier } from '../worker/db/naming-schemes.ts';
import { apiClient, call, login, type ApiClient } from './helpers.ts';
import { addItem, createSite, createUserSession } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { ClientTree, ItemDetail, RoomDetail } from '../shared/schemas/responses.ts';
import type { Room } from '../shared/schemas/room.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

let api: ApiClient;
let cookie = '';

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
});
beforeEach(async () => {
  await api('/api/naming', { method: 'PUT', json: DEFAULT_NAMING_SCHEME });
});

describe('parent-scoped short IDs', () => {
  it('assigns every node an ID while retaining names, UUID routes and cable IDs', async () => {
    const site = await createSite(api);
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'Legacy run tag',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const tree = await api<ClientTree>(`/api/clients/${site.client}/tree`);
    expect(tree.client.identifier).toMatch(/^CL\d+$/u);
    expect(tree.properties[0]?.property.identifier).toBe('PR01');
    const room = tree.properties[0]?.rooms[0];
    expect(room?.room.identifier).toBe('RM01');
    expect(room?.racks[0]?.rack.identifier).toBe('RK01');
    expect(room?.racks[0]?.items[0]?.identifier).toBe('SW01');
    expect(drop).toMatchObject({
      label: 'Legacy run tag',
      identifier: 'DR01',
      cableId: 'CBL-0001',
    });
    const detail = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(detail.item).toMatchObject({ id: site.item, name: 'Core switch', identifier: 'SW01' });
    expect(identifierPath(detail.path, 13)).toBe(
      `${tree.client.identifier}/PR01/RM01/RK01/SW01/13`,
    );
    await api(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { identifier: 'CORE-SW', name: 'Core renamed' },
    });
    const reply1 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply1.item.id).toBe(site.item);
    const found = await api<SearchResponse>('/api/search?q=CORE-SW');
    expect(found.results.some((entry) => entry.id === site.item)).toBe(true);
    const reply2 = await api<SearchResponse>('/api/search?q=NO-SUCH-ID');
    expect(reply2.results).toHaveLength(0);
  });

  it('numbers concurrent siblings atomically and restarts under a different parent', async () => {
    const site = await createSite(api);
    const made = await Promise.all(
      Array.from(
        { length: 4 },
        async (_, index) =>
          await addItem(api, `/api/racks/${site.rack}`, 'switch', `Concurrent ${String(index)}`),
      ),
    );
    expect(made.map((item) => item.identifier).toSorted()).toEqual([
      'SW02',
      'SW03',
      'SW04',
      'SW05',
    ]);
    const roomItem = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Room switch');
    expect(roomItem.identifier).toBe('SW01');
    const rejected = await call(`/api/items/${site.item}/move`, {
      cookie,
      method: 'POST',
      json: { roomId: site.room },
    });
    expect(rejected.status).toBe(HTTP_STATUS.CONFLICT);
    const reply3 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply3.item.rackId).toBe(site.rack);
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { identifier: 'SW06' } });
    await api(`/api/items/${site.item}/move`, { method: 'POST', json: { roomId: site.room } });
    const reply4 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply4.item.identifier).toBe('SW06');
  });

  it('shares the parent namespace across types and honors sparse prefix settings', async () => {
    const site = await createSite(api);
    await api('/api/naming', {
      method: 'PUT',
      json: { ...DEFAULT_NAMING_SCHEME, prefixes: { switch: 'RK' } },
    });
    const item = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Alongside rack');
    expect(item.identifier).toBe('RK02');
    const clash = await call(`/api/items/${item.id}`, {
      cookie,
      method: 'PATCH',
      json: { identifier: 'RK01' },
    });
    expect(clash.status).toBe(HTTP_STATUS.CONFLICT);
    const { room } = await api<{ room: Room }>(
      `/api/rooms/${site.room}/rooms`,
      { method: 'POST', json: { name: 'Inner', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    expect(room.identifier).toBe('RM01');
    await api('/api/naming', {
      method: 'PUT',
      json: { ...DEFAULT_NAMING_SCHEME, prefixes: { switch: 'CORE' }, separator: '-', pad: 3 },
    });
    const reply5 = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'Custom');
    expect(reply5.identifier).toBe('CORE-001');
    const reply6 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply6.item.identifier).toBe('SW01');
    const reply7 = await api<NamingScheme>('/api/naming');
    expect(reply7.prefixes.camera).toBe('CAM');
    const reply8 = await api<RoomDetail>(`/api/rooms/${room.id}`);
    expect(reply8.path.map((entry) => entry.identifier)).toContain('RM01');
  });

  it('enforces configured uppercase IDs and always refuses unsafe path characters', async () => {
    const site = await createSite(api);
    for (const identifier of ['lower', 'WITH SPACE', 'A/B']) {
      const reply9 = await call(`/api/items/${site.item}`, {
        cookie,
        method: 'PATCH',
        json: { identifier },
      });
      expect(reply9.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    await api('/api/naming', {
      method: 'PUT',
      json: { ...DEFAULT_NAMING_SCHEME, enforced: false },
    });
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { identifier: 'custom-lower' } });
    const reply10 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply10.item.identifier).toBe('custom-lower');
    const reply11 = await call(`/api/items/${site.item}`, {
      cookie,
      method: 'PATCH',
      json: { identifier: 'still unsafe' },
    });
    expect(reply11.status).toBe(HTTP_STATUS.BAD_REQUEST);
    await api('/api/naming', { method: 'PUT', json: DEFAULT_NAMING_SCHEME });
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { name: 'Unrelated edit' } });
    const reply12 = await api<ItemDetail>(`/api/items/${site.item}`);
    expect(reply12.item.identifier).toBe('custom-lower');
  });

  it('gives copies fresh IDs and replays an offline create without allocating twice', async () => {
    const site = await createSite(api);
    const { item: copy } = await api<{ item: Item }>(
      `/api/items/${site.item}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(copy.identifier).toBe('SW02');
    expect(copy.id).not.toBe(site.item);
    const id = crypto.randomUUID();
    const json = { ...itemInputSchema.parse(itemFixture(id, 'switch')), id, identifier: '' };
    const { item: first } = await api<{ item: Item }>(
      `/api/racks/${site.rack}/items`,
      { method: 'POST', json },
      HTTP_STATUS.CREATED,
    );
    const { item: replay } = await api<{ item: Item }>(`/api/racks/${site.rack}/items`, {
      method: 'POST',
      json,
    });
    expect(first.identifier).toBe('SW03');
    expect(replay).toEqual(first);
    const reply13 = await addItem(api, `/api/racks/${site.rack}`, 'switch', 'Next');
    expect(reply13.identifier).toBe('SW04');
  });

  it('uses item holders and port parents in full paths and in the ID namespace', async () => {
    const site = await createSite(api);
    const shelf = await addItem(api, `/api/racks/${site.rack}`, 'shelf', 'Shelf');
    const input = itemInputSchema.parse(
      itemFixture(crypto.randomUUID(), 'switch', { parentItemId: shelf.id }),
    );
    const { item } = await api<{ item: Item }>(
      `/api/racks/${site.rack}/items`,
      { method: 'POST', json: input },
      HTTP_STATUS.CREATED,
    );
    expect(item.identifier).toBe('SW01');
    const reply14 = await api<ItemDetail>(`/api/items/${item.id}`);
    expect(identifierPath(reply14.path)).toMatch(/\/SHF01\/SW01$/u);
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { details: { portCount: 24 } } });
    const phone = itemInputSchema.parse(
      itemFixture(crypto.randomUUID(), 'phone', {
        portParentItemId: site.item,
        portParentPort: 13,
      }),
    );
    const { item: child } = await api<{ item: Item }>(
      `/api/racks/${site.rack}/items`,
      { method: 'POST', json: phone },
      HTTP_STATUS.CREATED,
    );
    const reply15 = await api<ItemDetail>(`/api/items/${child.id}`);
    expect(identifierPath(reply15.path)).toMatch(/\/SW01\/13\/PH01$/u);
  });

  it('protects settings and reports corrupt persistence instead of silently defaulting', async () => {
    const reply16 = await call('/api/naming');
    expect(reply16.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const reply17 = await call('/api/naming', {
      cookie,
      method: 'PUT',
      headers: { Origin: 'https://other.invalid' },
      json: DEFAULT_NAMING_SCHEME,
    });
    expect(reply17.status).toBe(HTTP_STATUS.FORBIDDEN);
    const userCookie = await createUserSession(api, 'naming-user', 'test-only strong phrase 2026');
    const reply18 = await call('/api/naming', {
      cookie: userCookie,
      method: 'PUT',
      json: DEFAULT_NAMING_SCHEME,
    });
    expect(reply18.status).toBe(HTTP_STATUS.FORBIDDEN);
    const reply19 = await call('/api/naming', {
      cookie,
      method: 'PUT',
      json: { prefixes: { switch: 'lower' } },
    });
    expect(reply19.status).toBe(HTTP_STATUS.BAD_REQUEST);
    await expect(savedIdentifier(env.DB, 'items', crypto.randomUUID())).rejects.toThrow(
      'The saved node has no short ID',
    );
    await env.DB.prepare(
      `UPDATE organization_naming SET prefixes = '{"switch":42}' WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}'`,
    ).run();
    await expect(getNamingScheme(env.DB, DEFAULT_ORGANIZATION_ID)).rejects.toThrow(
      'The stored naming scheme is invalid',
    );
    const corrupt = await call('/api/naming', { cookie });
    expect(corrupt.status).toBe(HTTP_STATUS.INTERNAL_SERVER_ERROR);
    await env.DB.prepare(
      `UPDATE organization_naming SET prefixes = '{}' WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}'`,
    ).run();
    await expect(getNamingScheme(env.DB, DEFAULT_ORGANIZATION_ID)).rejects.toThrow(
      'The stored naming scheme is missing a prefix',
    );
    await env.DB.prepare(
      `DELETE FROM organization_naming WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}'`,
    ).run();
    await expect(getNamingScheme(env.DB, DEFAULT_ORGANIZATION_ID)).rejects.toThrow(
      'The naming scheme is missing',
    );
  });
});
