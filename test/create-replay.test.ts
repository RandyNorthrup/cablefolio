// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { apiClient, call, login, type ApiClient } from './helpers.ts';
import { createSite, createUserSession, DEVICE } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Room } from '../shared/schemas/room.ts';

let api: ApiClient;
let cookie = '';
const PROPERTY = {
  name: 'Studio',
  addressLine1: '',
  addressLine2: '',
  city: '',
  region: '',
  postalCode: '',
};
const ROOM = { name: 'Closet', floor: '' };
const RACK = { name: 'Rack A', depth: '', mountType: '' };
const ITEM = { ...DEVICE, type: 'switch', name: 'Core switch', details: {} };
const DROP = {
  label: 'Outlet',
  lengthValue: null,
  lengthUnit: 'ft',
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  fromLocationText: '',
  fromNode: null,
};

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
});

describe('UUID create replay ownership', () => {
  it('binds property, room, rack, device and drop replays to the actual parent', async () => {
    const first = await createSite(api);
    const second = await createSite(api);
    const clientReplay = await api<{ client: { id: string } }>('/api/clients', {
      method: 'POST',
      json: { id: first.client, name: 'Photo Co' },
    });
    expect(clientReplay.client.id).toBe(first.client);
    const { room: sibling } = await api<{ room: Room }>(
      `/api/properties/${first.property}/rooms`,
      { method: 'POST', json: ROOM },
      HTTP_STATUS.CREATED,
    );
    const dropReply = await api<{ drop: { id: string } }>(
      `/api/rooms/${first.room}/drops`,
      { method: 'POST', json: DROP },
      HTTP_STATUS.CREATED,
    );
    const cases = [
      {
        id: first.property,
        input: PROPERTY,
        good: `/api/clients/${first.client}/properties`,
        bad: `/api/clients/${second.client}/properties`,
        key: 'property',
      },
      {
        id: first.room,
        input: ROOM,
        good: `/api/properties/${first.property}/rooms`,
        bad: `/api/properties/${second.property}/rooms`,
        key: 'room',
      },
      {
        id: first.room,
        input: ROOM,
        good: `/api/properties/${first.property}/rooms`,
        bad: `/api/rooms/${sibling.id}/rooms`,
        key: 'room',
      },
      {
        id: first.rack,
        input: RACK,
        good: `/api/rooms/${first.room}/racks`,
        bad: `/api/rooms/${sibling.id}/racks`,
        key: 'rack',
      },
      {
        id: first.item,
        input: ITEM,
        good: `/api/racks/${first.rack}/items`,
        bad: `/api/racks/${second.rack}/items`,
        key: 'item',
      },
      {
        id: first.item,
        input: ITEM,
        good: `/api/racks/${first.rack}/items`,
        bad: `/api/rooms/${first.room}/items`,
        key: 'item',
      },
      {
        id: dropReply.drop.id,
        input: DROP,
        good: `/api/rooms/${first.room}/drops`,
        bad: `/api/rooms/${second.room}/drops`,
        key: 'drop',
      },
    ];
    for (const entry of cases) {
      const json = { ...entry.input, id: entry.id };
      const replay = await api<Record<string, { id: string }>>(entry.good, {
        method: 'POST',
        json,
      });
      expect(replay[entry.key]?.id).toBe(entry.id);
      const refused = await call(entry.bad, { cookie, method: 'POST', json });
      expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
      expect(await refused.json()).toMatchObject({ error: API_ERROR.ID_TAKEN });
    }
  });

  it('checks inventory property ownership without adding private scope metadata to its reply', async () => {
    const first = await createSite(api);
    const second = await createSite(api);
    const id = crypto.randomUUID();
    const json = { ...ITEM, id, name: '' };
    const made = await api<{ item: Item }>(
      `/api/properties/${first.property}/items`,
      { method: 'POST', json },
      HTTP_STATUS.CREATED,
    );
    const replay = await api<{ item: Item }>(`/api/properties/${first.property}/items`, {
      method: 'POST',
      json,
    });
    expect(made.item.name).not.toBe('');
    expect(replay).toEqual(made);
    expect(replay.item).not.toHaveProperty('propertyId');
    const refused = await call(`/api/properties/${second.property}/items`, {
      cookie,
      method: 'POST',
      json,
    });
    expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await refused.json()).not.toHaveProperty('item');
  });

  it('replays an existing rack device before testing new-placement reservations', async () => {
    const site = await createSite(api);
    await api(`/api/racks/${site.rack}`, { method: 'PATCH', json: { units: 4 } });
    const json = { ...ITEM, id: crypto.randomUUID(), name: '', units: 1 };
    const made = await api<{ item: Item }>(
      `/api/racks/${site.rack}/items`,
      { method: 'POST', json },
      HTTP_STATUS.CREATED,
    );
    await api(
      `/api/racks/${site.rack}/reservations`,
      {
        method: 'POST',
        json: { startUnit: 2, endUnit: 2, label: 'Next new device would collide' },
      },
      HTTP_STATUS.CREATED,
    );
    const replay = await api<{ item: Item }>(`/api/racks/${site.rack}/items`, {
      method: 'POST',
      json,
    });
    expect(replay).toEqual(made);
    const newDevice = await call(`/api/racks/${site.rack}/items`, {
      cookie,
      method: 'POST',
      json: { ...json, id: crypto.randomUUID() },
    });
    expect(newDevice.status).toBe(HTTP_STATUS.CONFLICT);
  });

  it('binds non-node records to their client, property, node type or checklist', async () => {
    const first = await createSite(api);
    const second = await createSite(api);
    const cases = [
      {
        input: {
          name: 'Renewal',
          kind: 'licence',
          identifier: '',
          expiresOn: '2027-01-01',
          renewalNotes: '',
        },
        good: `/api/clients/${first.client}/records`,
        bad: `/api/clients/${second.client}/records`,
      },
      {
        input: { name: 'Desk', role: '', phone: '', email: '', preferred: false },
        good: `/api/properties/${first.property}/contacts`,
        bad: `/api/clients/${first.client}/contacts`,
      },
      {
        input: { body: 'Check the cabling' },
        good: `/api/rooms/${first.room}/notes`,
        bad: `/api/rooms/${second.room}/notes`,
      },
      {
        input: { title: 'Procedure', body: '', template: '' },
        good: `/api/clients/${first.client}/articles`,
        bad: `/api/properties/${first.property}/articles`,
      },
      {
        input: { name: 'Commissioning', template: 'custom' },
        good: `/api/properties/${first.property}/checklists`,
        bad: `/api/properties/${second.property}/checklists`,
      },
      {
        input: {
          tag: 10,
          name: 'Staff',
          subnet: '',
          gateway: '',
          purpose: '',
          notes: '',
          subnet6: '',
          gateway6: '',
          dhcpStart: '',
          dhcpEnd: '',
        },
        good: `/api/properties/${first.property}/vlans`,
        bad: `/api/properties/${second.property}/vlans`,
      },
    ];
    for (const entry of cases) {
      const id = crypto.randomUUID();
      const json = { ...entry.input, id };
      const made = await api<Record<string, { id: string }>>(
        entry.good,
        { method: 'POST', json },
        HTTP_STATUS.CREATED,
      );
      const replay = await api<Record<string, { id: string }>>(entry.good, {
        method: 'POST',
        json,
      });
      expect(replay).toEqual(made);
      const refused = await call(entry.bad, { cookie, method: 'POST', json });
      expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
    }
  });

  it('keeps checklist steps and authored notes bound to their original owner', async () => {
    const site = await createSite(api);
    const first = await api<{ checklist: { id: string } }>(
      `/api/properties/${site.property}/checklists`,
      { method: 'POST', json: { name: 'First', template: 'custom' } },
      HTTP_STATUS.CREATED,
    );
    const second = await api<{ checklist: { id: string } }>(
      `/api/properties/${site.property}/checklists`,
      { method: 'POST', json: { name: 'Second', template: 'custom' } },
      HTTP_STATUS.CREATED,
    );
    const step = { id: crypto.randomUUID(), text: 'Verify ports' };
    const made = await api(
      `/api/checklists/${first.checklist.id}/items`,
      { method: 'POST', json: step },
      HTTP_STATUS.CREATED,
    );
    expect(
      await api(`/api/checklists/${first.checklist.id}/items`, { method: 'POST', json: step }),
    ).toEqual(made);
    const wrongList = await call(`/api/checklists/${second.checklist.id}/items`, {
      cookie,
      method: 'POST',
      json: step,
    });
    expect(wrongList.status).toBe(HTTP_STATUS.CONFLICT);
    const note = { id: crypto.randomUUID(), body: 'Owner note' };
    await api(`/api/rooms/${site.room}/notes`, { method: 'POST', json: note }, HTTP_STATUS.CREATED);
    const otherAuthor = await createUserSession(
      api,
      'replay-author',
      'test-only author phrase 2026',
    );
    const wrongAuthor = await call(`/api/rooms/${site.room}/notes`, {
      cookie: otherAuthor,
      method: 'POST',
      json: note,
    });
    expect(wrongAuthor.status).toBe(HTTP_STATUS.CONFLICT);
  });

  it('checks node type even when two valid node classes share the same UUID', async () => {
    const site = await createSite(api);
    await api(
      `/api/clients/${site.client}/properties`,
      { method: 'POST', json: { ...PROPERTY, id: site.client } },
      HTTP_STATUS.CREATED,
    );
    const contact = {
      id: crypto.randomUUID(),
      name: 'Desk',
      role: '',
      phone: '',
      email: '',
      preferred: false,
    };
    await api(
      `/api/properties/${site.client}/contacts`,
      { method: 'POST', json: contact },
      HTTP_STATUS.CREATED,
    );
    const refused = await call(`/api/clients/${site.client}/contacts`, {
      cookie,
      method: 'POST',
      json: contact,
    });
    expect(refused.status).toBe(HTTP_STATUS.CONFLICT);
  });

  it('never returns another client’s room, device or record through an allowed create URL', async () => {
    const allowed = await createSite(api);
    const other = await createSite(api);
    await api(`/api/items/${other.item}`, { method: 'PATCH', json: { serial: 'PRIVATE-SERIAL' } });
    const otherRecord = await api<{ record: { id: string } }>(
      `/api/clients/${other.client}/records`,
      {
        method: 'POST',
        json: {
          name: 'Renewal',
          kind: 'licence',
          identifier: 'PRIVATE-LICENSE',
          expiresOn: '2027-01-01',
          renewalNotes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const limited = await createUserSession(api, 'replay-limited', 'test-only replay phrase 2026');
    await env.DB.prepare(
      'UPDATE memberships SET client_scope = ?1 WHERE user_id = (SELECT id FROM users WHERE username = ?2)',
    )
      .bind(allowed.client, 'replay-limited')
      .run();
    const cases = [
      { path: `/api/properties/${allowed.property}/rooms`, json: { ...ROOM, id: other.room } },
      { path: `/api/racks/${allowed.rack}/items`, json: { ...ITEM, id: other.item } },
      {
        path: `/api/clients/${allowed.client}/records`,
        json: {
          id: otherRecord.record.id,
          name: 'Renewal',
          kind: 'licence',
          identifier: '',
          expiresOn: '2027-01-01',
          renewalNotes: '',
        },
      },
    ];
    for (const entry of cases) {
      const response = await call(entry.path, {
        cookie: limited,
        method: 'POST',
        json: entry.json,
      });
      expect(response.status).toBe(HTTP_STATUS.CONFLICT);
      const text = await response.text();
      expect(text).not.toContain('PRIVATE-');
      expect(text).not.toContain(other.client);
    }
    const clientReplay = await call('/api/clients', {
      cookie: limited,
      method: 'POST',
      json: { id: other.client, name: 'Photo Co' },
    });
    expect(clientReplay.status).toBe(HTTP_STATUS.FORBIDDEN);
  });
});
