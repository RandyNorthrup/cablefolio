// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { apiClient, login, type ApiClient } from './helpers.ts';
import { createSite, itemHistory, type Site } from './site.ts';
import type { Contact } from '../shared/schemas/contact.ts';
import type { Item } from '../shared/schemas/item.ts';

// The device data-model spine against the real Worker: the make suggestions and
// the rack faces with the rear rule.

let owner: ApiClient;

beforeAll(async () => {
  owner = apiClient(await login());
});

/** Post an item into a rack, with any extra fields (make, face, full depth). */
async function addItem(
  rackId: string,
  extra: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<Item> {
  const { item } = await owner<{ item: Item }>(
    `/api/racks/${rackId}/items`,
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
        ...extra,
      },
    },
    expected,
  );
  return item;
}

describe('make suggestions', () => {
  it('lists the makes in use, deduplicated without regard to case and sorted, blanks left out', async () => {
    const site = await createSite(owner, { client: 'Makes Co', property: 'HQ' });
    await addItem(site.rack, { make: 'Ubiquiti', name: 'SW1' });
    await addItem(site.rack, { make: 'ubiquiti', name: 'SW2' });
    await addItem(site.rack, { make: 'Cisco', name: 'SW3' });
    await addItem(site.rack, { make: '', name: 'SW4' });
    const { makes } = await owner<{ makes: string[] }>('/api/items/makes');
    expect(makes).toContain('Cisco');
    expect(makes).toContain('Ubiquiti');
    // Blank makes are never suggested, and one make appears once whatever the case.
    expect(makes).not.toContain('');
    expect(makes.filter((make) => make.toLowerCase() === 'ubiquiti')).toHaveLength(1);
    // Sorted: Cisco comes before Ubiquiti.
    expect(makes.indexOf('Cisco')).toBeLessThan(makes.indexOf('Ubiquiti'));
  });
});

describe('rack faces and the rear rule', () => {
  let site: Site;

  beforeAll(async () => {
    site = await createSite(owner, { client: 'Faces Co', property: 'HQ', rack: 'Tall rack' });
    // Give the rack a known height so the rear rule has a capacity to judge.
    await owner(`/api/racks/${site.rack}`, { method: 'PATCH', json: { units: 4 } }, HTTP_STATUS.OK);
  });

  it('records a face and depth on a device, defaulting to a shallow front', async () => {
    const shallow = await addItem(site.rack, { name: 'Front SW', units: 1 });
    expect(shallow.face).toBe('front');
    expect(shallow.fullDepth).toBe(false);
    const rear = await addItem(site.rack, { name: 'Rear SW', units: 1, face: 'back' });
    expect(rear.face).toBe('back');
  });

  it('lets a full-depth device block a second rear device, while the front stays open', async () => {
    const depthSite = await createSite(owner, { client: 'Depth Co', property: 'HQ', rack: 'R' });
    const rack = depthSite.rack;
    await owner(`/api/racks/${rack}`, { method: 'PATCH', json: { units: 4 } }, HTTP_STATUS.OK);
    // A full-depth 4U device fills the rear of the 4U rack.
    await addItem(rack, { name: 'Full', units: 4, fullDepth: true });
    // A rear device now has no room (the helper asserts the 400 for us).
    await addItem(rack, { name: 'Rear', units: 1, face: 'back' }, HTTP_STATUS.BAD_REQUEST);
    // A front one still fits, since a shallow front and the full-depth share the units.
    const front = await addItem(rack, { name: 'Front', units: 1, face: 'front' });
    expect(front.face).toBe('front');
  });

  it('refuses turning a device full-depth when the rear cannot hold it', async () => {
    const editSite = await createSite(owner, { client: 'Edit Co', property: 'HQ', rack: 'R' });
    const rack = editSite.rack;
    await owner(`/api/racks/${rack}`, { method: 'PATCH', json: { units: 4 } }, HTTP_STATUS.OK);
    await addItem(rack, { name: 'Rear 4U', units: 4, face: 'back' });
    const front = await addItem(rack, { name: 'Front 1U', units: 1, face: 'front' });
    // Making the front device full-depth would need a rear unit the rack does not have.
    const denied = await owner<{ error: string }>(
      `/api/items/${front.id}`,
      { method: 'PATCH', json: { fullDepth: true } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(denied.error).toBe(API_ERROR.VALIDATION);
  });
});

describe('purchase and operation details', () => {
  it('records the dates, the cost, the PO, and the vendor as one of the client’s contacts', async () => {
    const site = await createSite(owner, { client: 'Asset Co', item: 'Core' });
    const { contact } = await owner<{ contact: Contact }>(
      `/api/clients/${site.client}/contacts`,
      {
        method: 'POST',
        json: { name: 'Ingram Micro', role: 'Vendor', phone: '', email: '', preferred: false },
      },
      HTTP_STATUS.CREATED,
    );
    const item = await addItem(site.rack, {
      name: 'Asset switch',
      supplier: 'Ingram',
      operationStart: '2026-02-01',
      decommissionedOn: '2031-02-01',
      costCents: 129_900,
      poNumber: 'PO-4471',
      supplierContactId: contact.id,
    });
    expect(item).toMatchObject({
      operationStart: '2026-02-01',
      decommissionedOn: '2031-02-01',
      costCents: 129_900,
      poNumber: 'PO-4471',
      supplierContactId: contact.id,
      // The free text stays beside the contact rather than being replaced.
      supplier: 'Ingram',
    });

    // A device that names none of them is created exactly as before.
    const plain = await addItem(site.rack, { name: 'Plain switch' });
    expect(plain).toMatchObject({
      operationStart: null,
      decommissionedOn: null,
      costCents: null,
      poNumber: '',
      supplierContactId: null,
    });

    // An edit names the change field by field in the history.
    await owner<{ item: Item }>(`/api/items/${item.id}`, {
      method: 'PATCH',
      json: { costCents: 99_900, poNumber: 'PO-4472' },
    });
    const history = await itemHistory(owner, item.id);
    expect(history[0]).toBe('updated: Cost, PO number');

    // A cost that is not a whole number of cents is refused, not rounded.
    await owner(
      `/api/items/${item.id}`,
      { method: 'PATCH', json: { costCents: 12.5 } },
      HTTP_STATUS.BAD_REQUEST,
    );

    // Removing the contact loosens the link; the device and its supplier stay.
    await owner(`/api/contacts/${contact.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const { item: after } = await owner<{ item: Item }>(`/api/items/${item.id}`);
    expect(after).toMatchObject({ supplierContactId: null, supplier: 'Ingram' });
  });
});

describe('more than one MAC per device', () => {
  it('keeps the other MACs in the stored form, refuses a repeat, and names the change in the history', async () => {
    const site = await createSite(owner, { client: 'Many MAC Co', item: 'Core' });
    const nas = await addItem(site.rack, {
      type: 'server_nas',
      name: 'Backup NAS',
      macAddress: 'aa:bb:cc:00:00:01',
      extraMacs: [
        { mac: 'AA-BB-CC-00-00-02', label: 'NIC 2' },
        { mac: 'aabb.cc00.0003', label: ' iDRAC ' },
      ],
    });
    // Each extra MAC is stored as colon pairs whatever way it was typed.
    expect(nas.extraMacs).toEqual([
      { mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' },
      { mac: 'aa:bb:cc:00:00:03', label: 'iDRAC' },
    ]);
    const { item: read } = await owner<{ item: Item }>(`/api/items/${nas.id}`);
    expect(read.extraMacs).toEqual(nas.extraMacs);

    // A device created without any has none, exactly as before.
    const plain = await addItem(site.rack, { name: 'Plain switch' });
    expect(plain.extraMacs).toEqual([]);

    // Not a MAC, the main MAC again, or one MAC listed twice: each refused.
    await addItem(
      site.rack,
      { extraMacs: [{ mac: 'not-a-mac', label: '' }] },
      HTTP_STATUS.BAD_REQUEST,
    );
    const repeatsMain = await owner<{ message: string }>(
      `/api/racks/${site.rack}/items`,
      {
        method: 'POST',
        json: {
          type: 'switch',
          name: 'Twin',
          make: '',
          model: '',
          serial: '',
          ipAddress: '',
          macAddress: 'AA:BB:CC:00:00:09',
          extraMacs: [{ mac: 'aabbcc000009', label: '' }],
          firmware: '',
          locationNote: '',
          details: {},
          extras: [],
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(repeatsMain.message).toBe('aa:bb:cc:00:00:09 is already the main MAC address');
    await owner(
      `/api/items/${nas.id}`,
      {
        method: 'PATCH',
        json: {
          extraMacs: [
            { mac: 'aa:bb:cc:00:00:02', label: '' },
            { mac: 'AA:BB:CC:00:00:02', label: 'again' },
          ],
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    // An edit judges the merged device: a new main MAC that one of the
    // stored extras already holds is the same port twice.
    await owner(
      `/api/items/${nas.id}`,
      { method: 'PATCH', json: { macAddress: 'aa-bb-cc-00-00-03' } },
      HTTP_STATUS.BAD_REQUEST,
    );

    // A good edit is recorded field by field, the list said as the page says it.
    await owner<{ item: Item }>(`/api/items/${nas.id}`, {
      method: 'PATCH',
      json: { extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }] },
    });
    const { changes } = await owner<{
      changes: { action: string; fields: { label: string; before: string; after: string }[] }[];
    }>(`/api/items/${nas.id}/history`);
    expect(changes[0]?.fields).toEqual([
      {
        label: 'Other MACs',
        before: 'aa:bb:cc:00:00:02 (NIC 2), aa:bb:cc:00:00:03 (iDRAC)',
        after: 'aa:bb:cc:00:00:02 (NIC 2)',
      },
    ]);

    // A copy keeps every MAC, the way it keeps the main one.
    const { item: copy } = await owner<{ item: Item }>(
      `/api/items/${nas.id}/duplicate`,
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    expect(copy.extraMacs).toEqual([{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }]);
  });
});
