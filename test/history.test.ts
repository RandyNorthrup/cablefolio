// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HISTORY_PAGE_SIZE, HTTP_STATUS } from '../shared/constants.ts';
import { TEST_USERNAME } from './fixtures.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { addRoom, createSite, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Change, History } from '../shared/schemas/history.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Rack } from '../shared/schemas/rack.ts';
import type { Room } from '../shared/schemas/room.ts';

// The change log against the real Worker: every write leaves a row that the
// node's history and every ancestor's history can read, edits say which
// fields moved, and a deletion stays readable from the node above.

let api: ApiClient;
let site: Site;

const DEVICE = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
};

async function historyOf(segment: string, id: string): Promise<History> {
  return await api<History>(`/api/${segment}/${id}/history`);
}

async function changesOf(segment: string, id: string): Promise<Change[]> {
  const { changes } = await historyOf(segment, id);
  return changes;
}

function lines(changes: readonly Change[]): [string, string, string][] {
  return changes.map((change) => [change.action, change.nodeName, change.summary]);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, {
    client: 'History Co',
    property: 'Annex',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
});

describe('change history', () => {
  it('records who added each node, newest first, and needs a session', async () => {
    const anonymous = await call(`/api/clients/${site.client}/history`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);

    const { changes, truncated } = await historyOf('clients', site.client);
    expect(truncated).toBe(false);
    expect(lines(changes)).toEqual([
      ['created', 'Core switch', 'Switch added'],
      ['created', 'Rack A', 'Rack added'],
      ['created', 'Closet', 'Room added'],
      ['created', 'Annex', 'Property added'],
      ['created', 'History Co', 'Client added'],
    ]);
    expect(changes.every((change) => change.username === TEST_USERNAME)).toBe(true);
    expect(changes[0]?.path.map((entry) => entry.name)).toEqual([
      'History Co',
      'Annex',
      'Closet',
      'Rack A',
      'Core switch',
    ]);

    // A rack's history holds only what sits at or under it
    const rack = await historyOf('racks', site.rack);
    expect(rack.changes.map((change) => change.nodeName)).toEqual(['Core switch', 'Rack A']);

    const missing = await call(`/api/rooms/${site.item}/history`, { cookie: await login() });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('records an edit field by field, and nothing when nothing changed', async () => {
    const patch = {
      name: 'Core',
      ipAddress: '10.0.0.5',
      details: {
        portCount: 24,
        ports: [{ number: 3, label: 'Uplink', vlan: '', connectedTo: '', poe: false }],
      },
    };
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: patch });
    const before = await changesOf('items', site.item);
    expect(before[0]?.action).toBe('updated');
    expect(before[0]?.summary).toBe('Name, IP address, Port count, Port 3 label');
    expect(before[0]?.fields).toEqual([
      { label: 'Name', before: 'Core switch', after: 'Core' },
      { label: 'IP address', before: '', after: '10.0.0.5' },
      { label: 'Port count', before: '', after: '24' },
      { label: 'Port 3 label', before: '', after: 'Uplink' },
    ]);

    await api(`/api/items/${site.item}`, { method: 'PATCH', json: patch });
    const after = await changesOf('items', site.item);
    expect(after).toHaveLength(before.length);
  });

  it('records the lifecycle as words and dates, and the item reads them back', async () => {
    const { item } = await api<{ item: Item }>(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: {
        status: 'spare',
        purchasedOn: '2026-08-15',
        warrantyEnds: '2029-08-15',
        supplier: 'Ingram',
        orderRef: 'PO-4471',
      },
    });
    expect(item).toMatchObject({
      status: 'spare',
      purchasedOn: '2026-08-15',
      installedOn: null,
      warrantyEnds: '2029-08-15',
      supportEnds: null,
      supplier: 'Ingram',
      orderRef: 'PO-4471',
    });
    const [latest] = await changesOf('items', site.item);
    expect(latest?.summary).toBe('Status, Purchased, Warranty ends, Supplier, Order reference');
    expect(latest?.fields).toEqual([
      { label: 'Status', before: 'Installed', after: 'Spare' },
      { label: 'Purchased', before: '', after: '2026-08-15' },
      { label: 'Warranty ends', before: '', after: '2029-08-15' },
      { label: 'Supplier', before: '', after: 'Ingram' },
      { label: 'Order reference', before: '', after: 'PO-4471' },
    ]);
    // A date that is not one is refused with the field named.
    const bad = await api<{ issues: { path: string; message: string }[] }>(
      `/api/items/${site.item}`,
      { method: 'PATCH', json: { warrantyEnds: '2029-02-30' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(bad.issues).toEqual([{ path: 'warrantyEnds', message: 'A date is YYYY-MM-DD' }]);
    // A copy keeps the lifecycle as it stands, status included.
    const { item: copy } = await api<{ item: Item }>(
      `/api/items/${site.item}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(copy).toMatchObject({ status: 'spare', warrantyEnds: '2029-08-15', supplier: 'Ingram' });
    // Back to the norm (and no copy left), so the tests after this one see what they expect.
    await api(`/api/items/${copy.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { status: 'installed' } });
  });

  it('says where a cable run comes from by name', async () => {
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-01',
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
    await api(`/api/drops/${drop.id}`, {
      method: 'PATCH',
      json: { fromNode: { type: 'item', id: site.item, port: 4 }, cableType: 'cat6a' },
    });
    const { changes } = await historyOf('drops', drop.id);
    expect(lines(changes)).toEqual([
      ['updated', 'D-01', 'Cable, Comes from'],
      ['created', 'D-01', 'Cable run added'],
    ]);
    expect(changes[0]?.fields.map((field) => field.after)).toEqual(['Cat6a', 'Core port 4']);
  });

  it('records moves, copies, reorders, links and unlinks under both devices', async () => {
    const office = await addRoom(api, site.property, 'Office');
    await api(`/api/items/${site.item}/move`, { method: 'POST', json: { roomId: office.id } });
    await api(`/api/items/${site.item}/move`, {
      method: 'POST',
      json: { rackId: site.rack, parentItemId: null },
    });
    const { item: copy } = await api<{ item: Item }>(
      `/api/items/${site.item}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/racks/${site.rack}/order`, {
      method: 'PUT',
      json: { itemIds: [copy.id, site.item] },
    });
    const { item: edge } = await api<{ item: Item }>(
      `/api/racks/${site.rack}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'switch', name: 'Edge', details: { portCount: 8 } },
      },
      HTTP_STATUS.CREATED,
    );
    const { connection } = await api<{ connection: Connection }>(
      `/api/clients/${site.client}/connections`,
      {
        method: 'POST',
        json: {
          a: { itemId: site.item, port: 1 },
          b: { itemId: edge.id, port: 2 },
          medium: 'cable',
          fiberMode: null,
          termination: 'rj45',
          dropId: null,
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/connections/${connection.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);

    const core = await changesOf('items', site.item);
    expect(lines(core).slice(0, 4)).toEqual([
      ['unlinked', 'Core', 'Port 1 ↔ Edge port 2 over ethernet cable'],
      ['linked', 'Core', 'Port 1 ↔ Edge port 2 over ethernet cable'],
      ['moved', 'Core', 'From Office to Rack A'],
      ['moved', 'Core', 'From Rack A to Office'],
    ]);
    // The far device sees the link too, and the rack saw the copy and the new order
    const far = await changesOf('items', edge.id);
    expect(lines(far).map(([action]) => action)).toEqual(['unlinked', 'linked', 'created']);
    const rack = await changesOf('racks', site.rack);
    expect(lines(rack)).toContainEqual(['duplicated', 'Core (copy)', 'Copied from Core']);
    expect(lines(rack)).toContainEqual(['reordered', 'Rack A', 'Top to bottom: Core (copy), Core']);
  });

  it('keeps a deletion readable from above, with what went with it', async () => {
    const store = await addRoom(api, site.property, 'Store');
    await api<{ rack: Rack }>(
      `/api/rooms/${store.id}/racks`,
      {
        method: 'POST',
        json: { name: 'Rack S', depth: '', mountType: '', units: null },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/rooms/${store.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const property = await changesOf('properties', site.property);
    expect(lines(property)[0]).toEqual(['deleted', 'Store', 'Removed with 1 rack']);
    expect(property[0]?.path.map((entry) => entry.name)).toEqual(['History Co', 'Annex', 'Store']);
    const gone = await call(`/api/rooms/${store.id}/history`, { cookie: await login() });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('pages at the page size and lists the whole map without a node', async () => {
    for (let index = 0; index <= HISTORY_PAGE_SIZE; index += 1) {
      await api(`/api/clients/${site.client}`, {
        method: 'PATCH',
        json: { name: `History Co ${String(index)}` },
      });
    }
    const { changes, truncated } = await historyOf('clients', site.client);
    expect(changes).toHaveLength(HISTORY_PAGE_SIZE);
    expect(truncated).toBe(true);
    expect(changes[0]?.fields).toEqual([
      {
        label: 'Name',
        before: `History Co ${String(HISTORY_PAGE_SIZE - 1)}`,
        after: `History Co ${String(HISTORY_PAGE_SIZE)}`,
      },
    ]);
    const everything = await api<History>('/api/history');
    expect(everything.changes).toHaveLength(HISTORY_PAGE_SIZE);
    expect(everything.changes[0]).toEqual(changes[0]);
  });
});

describe('who made a change', () => {
  it('names the account by its display name as it is now, and by the username alone once it has none or is gone', async () => {
    const tech = await addAccount(api, 'hana', 'history-phrase-one-1');
    const member = apiClient(await signInAs('hana', 'history-phrase-one-1'));
    await member('/api/users/me', { method: 'PATCH', json: { displayName: 'Hana Tech' } });
    const { room } = await member<{ room: Room }>(
      `/api/properties/${site.property}/rooms`,
      { method: 'POST', json: { name: 'Hana room', floor: '' } },
      HTTP_STATUS.CREATED,
    );
    const who = async () => {
      const changes = await changesOf('rooms', room.id);
      return changes.map((change) => [change.username, change.displayName]);
    };
    expect(await who()).toEqual([['hana', 'Hana Tech']]);
    // The owner, who has set none, reads as the username alone.
    const { changes } = await historyOf('clients', site.client);
    expect(
      changes.filter((change) => change.username === TEST_USERNAME).map((c) => c.displayName),
    ).toContain('');
    // A renamed account reads by its new name on every row it made.
    await member('/api/users/me', { method: 'PATCH', json: { displayName: 'Hana R. Tech' } });
    expect(await who()).toEqual([['hana', 'Hana R. Tech']]);
    // Once the account is gone the row keeps the username it was written with.
    await api(`/api/users/${tech.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await who()).toEqual([['hana', '']]);
  });
});
