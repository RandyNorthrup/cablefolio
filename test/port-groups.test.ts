// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { addItem, createSite, DEVICE, patchRefusal, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { PortGroup, PortGroupInput } from '../shared/schemas/port-group.ts';
import type { ClientTree } from '../shared/schemas/responses.ts';

// LAG and mirror groups and a child off a port against the real Worker: the
// shared rules decide what is valid, the client tree carries the groups, and a
// child records the device and port it hangs off.

let cookie = '';
let api: ApiClient;
let site: Site;
let phone: Item;

function group(overrides: Partial<PortGroupInput>): PortGroupInput {
  return {
    itemId: site.item,
    kind: 'lag',
    label: 'ag0',
    memberPorts: [1, 2],
    monitorPort: null,
    notes: '',
    ...overrides,
  };
}

async function create(input: PortGroupInput, expected: number = HTTP_STATUS.CREATED) {
  return await api<{ portGroup: PortGroup; message?: string }>(
    `/api/clients/${site.client}/port-groups`,
    { method: 'POST', json: input },
    expected,
  );
}

async function list(): Promise<PortGroup[]> {
  const { portGroups } = await api<{ portGroups: PortGroup[] }>(
    `/api/clients/${site.client}/port-groups`,
  );
  return portGroups;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Groups Co', room: 'Closet', item: 'Core' });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { ...DEVICE, type: 'switch', name: 'Core', details: { portCount: 8 } },
  });
  phone = await addItem(api, `/api/rooms/${site.room}`, 'phone', 'Phone');
});

describe('link groups', () => {
  it('bonds ports into a LAG and carries it on the client tree', async () => {
    const { portGroup } = await create(group({}));
    expect(portGroup.kind).toBe('lag');
    expect(portGroup.memberPorts).toEqual([1, 2]);
    const tree = await api<ClientTree>(`/api/clients/${site.client}/tree`);
    expect(tree.portGroups?.map((entry) => entry.id)).toContain(portGroup.id);
  });

  it('mirrors source ports to a monitor port', async () => {
    const { portGroup } = await create(
      group({ kind: 'mirror', label: 'Span', memberPorts: [3], monitorPort: 5 }),
    );
    expect(portGroup.kind).toBe('mirror');
    expect(portGroup.monitorPort).toBe(5);
  });

  it('refuses a bond of one port, a mirror with no monitor, and a port already grouped', async () => {
    const bond = await create(group({ label: 'short', memberPorts: [7] }), HTTP_STATUS.BAD_REQUEST);
    expect(bond.message).toBeDefined();
    const mirror = await create(
      group({ kind: 'mirror', label: 'no-mon', memberPorts: [7], monitorPort: null }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(mirror.message).toBeDefined();
    // Ports 1 and 2 are already in the first LAG; 2 cannot join another group.
    const clash = await create(
      group({ label: 'ag1', memberPorts: [2, 6] }),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(clash.message).toBeDefined();
  });

  it('removes a group', async () => {
    const { portGroup } = await create(group({ label: 'temp', memberPorts: [6, 8] }));
    await api(`/api/port-groups/${portGroup.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const after = await list();
    expect(after.some((entry) => entry.id === portGroup.id)).toBe(false);
  });
});

describe('a child off a port', () => {
  it('records and clears the device and port a child hangs off', async () => {
    await api(`/api/items/${phone.id}`, {
      method: 'PATCH',
      json: { portParentItemId: site.item, portParentPort: 5 },
    });
    const set = await api<{ item: Item }>(`/api/items/${phone.id}`);
    expect(set.item.portParentItemId).toBe(site.item);
    expect(set.item.portParentPort).toBe(5);

    await api(`/api/items/${phone.id}`, {
      method: 'PATCH',
      json: { portParentItemId: null, portParentPort: null },
    });
    const cleared = await api<{ item: Item }>(`/api/items/${phone.id}`);
    expect(cleared.item.portParentItemId).toBeNull();
    expect(cleared.item.portParentPort).toBeNull();
  });

  it('refuses a device it cannot hang off, judged on the edit over the stored row', async () => {
    const refused = async (id: string, json: unknown) => await patchRefusal(api, id, json);
    // Half a reference: a port with no device, a device with no port.
    expect(await refused(phone.id, { portParentItemId: null, portParentPort: 3 })).toMatch(
      /needs the device/u,
    );
    expect(await refused(phone.id, { portParentItemId: site.item, portParentPort: null })).toMatch(
      /which port/u,
    );
    // Itself, a device that does not exist, and a port the switch does not have.
    expect(await refused(phone.id, { portParentItemId: phone.id, portParentPort: 1 })).toMatch(
      /own port/u,
    );
    expect(
      await refused(phone.id, { portParentItemId: crypto.randomUUID(), portParentPort: 1 }),
    ).toMatch(/does not exist/u);
    expect(await refused(phone.id, { portParentItemId: site.item, portParentPort: 9 })).toMatch(
      /only 8 ports/u,
    );
    // A device with no ports of its own, and one under another client.
    const printer = await addItem(api, `/api/rooms/${site.room}`, 'printer', 'Printer');
    expect(await refused(phone.id, { portParentItemId: printer.id, portParentPort: 1 })).toMatch(
      /no ports/u,
    );
    const elsewhere = await createSite(api, { client: 'Elsewhere Co' });
    expect(
      await refused(phone.id, { portParentItemId: elsewhere.item, portParentPort: 1 }),
    ).toMatch(/same client/u);
    // The merged state: the port alone is checked against the device already recorded.
    await api(`/api/items/${phone.id}`, {
      method: 'PATCH',
      json: { portParentItemId: site.item, portParentPort: 5 },
    });
    expect(await refused(phone.id, { portParentPort: 12 })).toMatch(/only 8 ports/u);
    // A loop: an edge switch off the core's port 6, then the core off the edge.
    const edge = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Edge', {
      portCount: 4,
    });
    await api(`/api/items/${edge.id}`, {
      method: 'PATCH',
      json: { portParentItemId: site.item, portParentPort: 6 },
    });
    expect(await refused(site.item, { portParentItemId: edge.id, portParentPort: 1 })).toMatch(
      /loop/u,
    );
    // An edit that leaves the port parent alone is not judged on it at all.
    await api(`/api/items/${phone.id}`, { method: 'PATCH', json: { name: 'Desk phone' } });
  });
});
