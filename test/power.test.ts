// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, OUTLET_MAX } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import {
  addItem,
  addProperty,
  addRoom,
  createSite,
  DEVICE,
  itemHistory,
  type Site,
} from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { ItemPower, PowerFeed, PowerFeedView } from '../shared/schemas/power.ts';

// Power feeds against the real Worker: the shared rules decide what may be
// plugged in, an outlet and a device are each taken by one feed, a source
// that loses outlets loses the feeds on them, and both devices carry the
// change in their history.

const UPS_OUTLETS = 4;
const PDU_OUTLETS = 2;

let cookie = '';
let api: ApiClient;
let site: Site;
let ups: Item;
let pdu: Item;
let ap: Item;
let elsewhere: Item;

function input(sourceItemId: string, outlet: number, fedItemId: string) {
  return { sourceItemId, outlet, fedItemId };
}

async function connect(body: unknown, expected: number = HTTP_STATUS.CREATED) {
  return await api<{ feed: PowerFeed; message?: string }>(
    `/api/clients/${site.client}/power`,
    { method: 'POST', json: body },
    expected,
  );
}

async function feeds(): Promise<PowerFeedView[]> {
  const { feeds: list } = await api<{ feeds: PowerFeedView[] }>(
    `/api/clients/${site.client}/power`,
  );
  return list;
}

async function itemPower(itemId: string): Promise<ItemPower> {
  return await api<ItemPower>(`/api/items/${itemId}/power`);
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Power Co', room: 'Closet', item: 'Core switch' });
  ups = await addItem(api, `/api/racks/${site.rack}`, 'ups', 'UPS 1', { outlets: UPS_OUTLETS });
  pdu = await addItem(api, `/api/racks/${site.rack}`, 'pdu', 'PDU 1', { outlets: PDU_OUTLETS });
  ap = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP 1');
  const annex = await addProperty(api, site.client, 'Annex');
  const store = await addRoom(api, annex.id, 'Store');
  elsewhere = await addItem(api, `/api/rooms/${store.id}`, 'switch', 'Annex switch');
});

describe('power feeds', () => {
  it('needs a session', async () => {
    const anonymous = await call(`/api/clients/${site.client}/power`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const write = await call(`/api/clients/${site.client}/power`, {
      method: 'POST',
      json: input(ups.id, 1, site.item),
    });
    expect(write.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('starts with none, and a UPS with every outlet free', async () => {
    expect(await feeds()).toEqual([]);
    const power = await itemPower(ups.id);
    expect(power.fedBy).toBeNull();
    expect(power.outlets).toHaveLength(UPS_OUTLETS);
    expect(power.outlets.every((row) => row.feedId === null)).toBe(true);
  });

  it('plugs the switch into an outlet and shows it from both devices', async () => {
    const { feed } = await connect(input(ups.id, 1, site.item));
    expect(feed).toMatchObject({ sourceItemId: ups.id, outlet: 1, fedItemId: site.item });

    const listed = await feeds();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.sourceName).toBe('UPS 1');
    expect(listed[0]?.fedName).toBe('Core switch');
    expect(listed[0]?.sourcePath.map((entry) => entry.type)).toEqual([
      'client',
      'property',
      'room',
      'rack',
      'item',
    ]);
    expect(listed[0]?.fedPath.at(-1)?.name).toBe('Core switch');

    const source = await itemPower(ups.id);
    expect(source.outlets[0]).toEqual({
      outlet: 1,
      feedId: feed.id,
      fedItemId: site.item,
      fedName: 'Core switch',
    });
    expect(source.outlets[1]?.feedId).toBeNull();
    const fed = await itemPower(site.item);
    expect(fed.fedBy).toEqual({
      feedId: feed.id,
      sourceItemId: ups.id,
      sourceName: 'UPS 1',
      outlet: 1,
    });
    expect(fed.outlets).toEqual([]);
  });

  it('writes the feed to the history of both devices', async () => {
    expect(await itemHistory(api, site.item)).toContain(
      'power_connected: Core switch ← UPS 1 outlet 1',
    );
    expect(await itemHistory(api, ups.id)).toContain(
      'power_connected: Core switch ← UPS 1 outlet 1',
    );
  });

  it('refuses with the rule that said no', async () => {
    const notASource = await connect(input(site.item, 1, ap.id), HTTP_STATUS.BAD_REQUEST);
    expect(notASource.message).toBe('Core switch is not a UPS, PDU, or power strip');
    const away = await connect(input(ups.id, 2, elsewhere.id), HTTP_STATUS.BAD_REQUEST);
    expect(away.message).toBe('Annex switch is not at the same property as UPS 1');
    const beyond = await connect(input(ups.id, UPS_OUTLETS + 1, ap.id), HTTP_STATUS.BAD_REQUEST);
    expect(beyond.message).toBe(`UPS 1 has only ${String(UPS_OUTLETS)} outlets`);
    const itself = await connect(input(ups.id, 2, ups.id), HTTP_STATUS.BAD_REQUEST);
    expect(itself.message).toBe('A power source cannot feed itself');
    // The schema bounds the outlet before any rule sees it.
    await connect(input(ups.id, OUTLET_MAX + 1, ap.id), HTTP_STATUS.BAD_REQUEST);
    await connect(input(ups.id, 0, ap.id), HTTP_STATUS.BAD_REQUEST);
    expect(await feeds()).toHaveLength(1);
  });

  it('refuses a taken outlet and an already-fed device with a conflict', async () => {
    const taken = await connect(input(ups.id, 1, ap.id), HTTP_STATUS.CONFLICT);
    expect(taken.message).toBe('Outlet 1 on UPS 1 already feeds Core switch');
    const already = await connect(input(ups.id, 2, site.item), HTTP_STATUS.CONFLICT);
    expect(already.message).toBe('Core switch is already fed by UPS 1 outlet 1');
  });

  it('feeds a PDU from the UPS, and a device from the PDU', async () => {
    await connect(input(ups.id, 2, pdu.id));
    await connect(input(pdu.id, 1, ap.id));
    const chain = await feeds();
    expect(chain.map((view) => `${view.sourceName} ${String(view.feed.outlet)}`)).toEqual([
      'UPS 1 1',
      'UPS 1 2',
      'PDU 1 1',
    ]);
    // The report says what the UPS takes down with it, through the PDU.
    const response = await call(`/api/clients/${site.client}/report`, { cookie });
    const html = await response.text();
    expect(html).toContain('If this UPS fails: Core switch, PDU 1, AP 1');
    expect(html).toContain('<td data-label="Outlet">1</td><td data-label="Feeds">Core switch</td>');
    expect(html).toContain('<dt>Power</dt><dd>UPS 1, outlet 2</dd>');
  });

  it('pulls the feeds on outlets an edited source no longer has, and counts them', async () => {
    const shrunk = await api<{ item: Item; brokenLinks: number; brokenFeeds: number }>(
      `/api/items/${ups.id}`,
      { method: 'PATCH', json: { ...DEVICE, type: 'ups', name: 'UPS 1', details: { outlets: 1 } } },
    );
    expect(shrunk.brokenFeeds).toBe(1);
    expect(shrunk.brokenLinks).toBe(0);
    const left = await feeds();
    expect(left.map((view) => view.feed.fedItemId)).toEqual([site.item, ap.id]);
    expect(await itemHistory(api, pdu.id)).toContain(
      'power_disconnected: PDU 1 ← UPS 1 outlet 2 (UPS 1 changed)',
    );
    // Its outlets are back, so the PDU can be plugged in again.
    await api(`/api/items/${ups.id}`, {
      method: 'PATCH',
      json: { details: { outlets: UPS_OUTLETS } },
    });
    await connect(input(ups.id, 2, pdu.id));
    expect(await feeds()).toHaveLength(3);
  });

  it('pulls every feed of a device that stops being a power source', async () => {
    const retyped = await api<{ item: Item; brokenFeeds: number }>(`/api/items/${pdu.id}`, {
      method: 'PATCH',
      json: { ...DEVICE, type: 'switch', name: 'PDU 1', details: {} },
    });
    // The feed out of the PDU goes; the one into it stays, since anything can be fed.
    expect(retyped.brokenFeeds).toBe(1);
    const left = await feeds();
    expect(left.map((view) => view.feed.fedItemId)).toEqual([site.item, pdu.id]);
    await api(`/api/items/${pdu.id}`, {
      method: 'PATCH',
      json: { ...DEVICE, type: 'pdu', name: 'PDU 1', details: { outlets: PDU_OUTLETS } },
    });
  });

  it('unplugs a feed, records it, and answers 404 for one that is gone', async () => {
    const listed = await feeds();
    const feed = listed.find((view) => view.feed.fedItemId === site.item)?.feed;
    await api(`/api/power/${feed?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/power/${feed?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    expect(await itemHistory(api, site.item)).toContain(
      'power_disconnected: Core switch ← UPS 1 outlet 1',
    );
    const power = await itemPower(site.item);
    expect(power.fedBy).toBeNull();
  });

  it('takes the feeds of a deleted device with it', async () => {
    const before = await feeds();
    expect(before.some((view) => view.feed.fedItemId === pdu.id)).toBe(true);
    await api(`/api/items/${pdu.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await feeds()).toEqual([]);
  });

  it('answers 404 for a client or an item that does not exist', async () => {
    const missing = crypto.randomUUID();
    const noClient = await api<{ error: string }>(
      `/api/clients/${missing}/power`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    expect(noClient.error).toBe(API_ERROR.NOT_FOUND);
    await api(`/api/items/${missing}/power`, {}, HTTP_STATUS.NOT_FOUND);
    await api(
      `/api/clients/${missing}/power`,
      { method: 'POST', json: input(ups.id, 3, ap.id) },
      HTTP_STATUS.NOT_FOUND,
    );
  });
});

describe('a power source over capacity', () => {
  it('lists a source whose devices draw more than it supplies, and drops it once they fit', async () => {
    const small = await addItem(api, `/api/racks/${site.rack}`, 'ups', 'UPS small', {
      outlets: 2,
      capacityWatts: 100,
    });
    const nas = await addItem(api, `/api/racks/${site.rack}`, 'server_nas', 'NAS', {
      drawWatts: 150,
    });
    await connect(input(small.id, 1, nas.id));
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.powerOverCapacity).toBeGreaterThanOrEqual(1);
    const attention = await api<Attention>('/api/attention');
    const row = attention.powerOverCapacity.rows.find((entry) => entry.id === small.id);
    expect(row).toMatchObject({
      type: 'item',
      name: 'UPS small',
      detail: 'UPS · 150 of 100 W · over capacity',
    });
    // The row leads to where the source sits.
    expect(row?.path.map((entry) => entry.name)).toEqual([
      'Power Co',
      'Studio',
      'Closet',
      'Rack A',
    ]);
    // A source with room to spare is not listed.
    await api(`/api/items/${small.id}`, {
      method: 'PATCH',
      json: { details: { outlets: 2, capacityWatts: 200 } },
    });
    const after = await api<Attention>('/api/attention');
    expect(after.powerOverCapacity.rows.some((entry) => entry.id === small.id)).toBe(false);
  });
});
