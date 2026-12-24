// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, WLAN_SSID_MAX_LENGTH } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, createSite, nodeHistory, type Site } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { Wlan } from '../shared/schemas/wlan.ts';
import type { ExportBody } from '../worker/db/export.ts';

// WLANs against the real Worker: one table per client, an SSID that cannot
// appear twice on it, a VLAN it may only map to within its own client, access
// points that broadcast WLANs by reference, a wireless device that joins one,
// every write a change-history entry on the client, found by search, in the
// export, and taken off its devices when it goes.

let api: ApiClient;
let site: Site;
let other: Site;
/** The devices the broadcast test made, read again by the removal test. */
let accessPoint = '';
let camera = '';

const ROW = { band: '', security: '', vlanId: null, hidden: false, notes: '' };

async function wlansOf(clientId: string): Promise<Wlan[]> {
  const { wlans } = await api<{ wlans: Wlan[] }>(`/api/clients/${clientId}/wlans`);
  return wlans;
}

async function addWlan(
  clientId: string,
  input: Partial<Wlan> & { readonly ssid: string },
): Promise<Wlan> {
  const { wlan } = await api<{ wlan: Wlan }>(
    `/api/clients/${clientId}/wlans`,
    { method: 'POST', json: { ...ROW, ...input } },
    HTTP_STATUS.CREATED,
  );
  return wlan;
}

async function detailsOf(itemId: string): Promise<Record<string, unknown>> {
  const { item } = await api<{ item: Item }>(`/api/items/${itemId}`);
  return item.details;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Wlan Co', property: 'Harbor Clinic' });
  other = await createSite(api, { client: 'Other Wireless', property: 'Elsewhere' });
});

describe('the WLAN table of a client', () => {
  it('needs a session, a client that exists, and an SSID it accepts', async () => {
    const anonymous = await call(`/api/clients/${site.client}/wlans`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await api(`/api/clients/${site.property}/wlans`, {}, HTTP_STATUS.NOT_FOUND);
    for (const [body, path] of [
      [{ ...ROW, ssid: ' '.repeat(3) }, 'ssid'],
      [{ ...ROW, ssid: 'x'.repeat(WLAN_SSID_MAX_LENGTH + 1) }, 'ssid'],
      [{ ...ROW, ssid: 'Acme', band: 'sixty gigahertz' }, 'band'],
      [{ ...ROW, ssid: 'Acme', security: 'WPA4' }, 'security'],
    ] as const) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/clients/${site.client}/wlans`,
        { method: 'POST', json: body },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual([path]);
    }
    expect(await wlansOf(site.client)).toEqual([]);
  });

  it('adds rows to one client, by SSID, and refuses a name it already has', async () => {
    const guest = await addWlan(site.client, {
      ssid: '  Acme-Guest ',
      band: '5 GHz',
      security: 'WPA3 Personal',
      notes: 'Rate limited',
    });
    expect(guest).toMatchObject({
      clientId: site.client,
      ssid: 'Acme-Guest',
      band: '5 GHz',
      security: 'WPA3 Personal',
      vlanId: null,
      hidden: false,
    });
    await addWlan(site.client, { ssid: 'Acme', hidden: true });
    const table = await wlansOf(site.client);
    expect(table.map((wlan) => wlan.ssid)).toEqual(['Acme', 'Acme-Guest']);
    // The same SSID again, in any case, is one WLAN and a 409.
    const clash = await api<{ error: string; message: string }>(
      `/api/clients/${site.client}/wlans`,
      { method: 'POST', json: { ...ROW, ssid: 'acme' } },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.error).toBe(API_ERROR.CONFLICT);
    // Another client's table is its own.
    await addWlan(other.client, { ssid: 'Acme' });
    const theirTable = await wlansOf(other.client);
    expect(theirTable.map((wlan) => wlan.ssid)).toEqual(['Acme']);
  });

  it('maps to a VLAN of its own client and refuses one from another', async () => {
    const { vlan } = await api<{ vlan: Vlan }>(
      `/api/clients/${site.client}/vlans`,
      {
        method: 'POST',
        json: {
          tag: 40,
          name: 'Voice',
          subnet: '',
          gateway: '',
          purpose: '',
          notes: '',
          subnet6: '',
          gateway6: '',
          dhcpStart: '',
          dhcpEnd: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const ours = await wlansOf(site.client);
    const mine = ours.find((entry) => entry.ssid === 'Acme');
    const [theirs] = await wlansOf(other.client);
    const { wlan } = await api<{ wlan: Wlan }>(`/api/wlans/${mine?.id ?? ''}`, {
      method: 'PATCH',
      json: { vlanId: vlan.id },
    });
    expect(wlan.vlanId).toBe(vlan.id);
    // The other client's WLAN cannot land on this client's VLAN.
    await api(
      `/api/wlans/${theirs?.id ?? ''}`,
      { method: 'PATCH', json: { vlanId: vlan.id } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(await nodeHistory(api, 'clients', site.client)).toContain('wlan_edited: Acme: VLAN');
  });

  it('is broadcast by an access point and joined by a wireless device, by reference', async () => {
    const wlans = await wlansOf(site.client);
    const ids = wlans.map((wlan) => wlan.id);
    const ap = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'Lobby AP', {
      ssids: ids,
      mountLocation: 'Ceiling',
    });
    accessPoint = ap.id;
    expect(await detailsOf(ap.id)).toMatchObject({ ssids: ids });
    const wireless = await addItem(api, `/api/rooms/${site.room}`, 'camera', 'Door camera', {
      wirelessWlan: ids[0],
    });
    camera = wireless.id;
    expect(await detailsOf(wireless.id)).toMatchObject({ wirelessWlan: ids[0] });
    // A broadcast list is ids, never free text: the old SSID string is refused.
    await api(
      `/api/items/${ap.id}`,
      { method: 'PATCH', json: { details: { ssids: 'Acme, Acme-Guest' } } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('finds a client by an SSID, and exports every WLAN as a row', async () => {
    const found = await api<SearchResponse>('/api/search?q=acme-guest');
    expect(found.results.map((result) => [result.type, result.matched])).toContainEqual([
      'client',
      'WLAN Acme-Guest · 5 GHz · WPA3 Personal',
    ]);
    const body = await api<ExportBody>('/api/export');
    expect(body.tables.wlans.map((row) => row['ssid'])).toEqual(
      expect.arrayContaining(['Acme', 'Acme-Guest']),
    );
  });

  it('names the WLANs in the client’s report', async () => {
    const response = await call(`/api/clients/${site.client}/report`, { cookie: await login() });
    const html = await response.text();
    expect(html).toContain('<p class="meta">WLANs</p>');
    expect(html).toContain('<td data-label="SSID"><span class="nobr">Acme-Guest</span></td>');
    // The access point's broadcast list prints as SSIDs, never as ids.
    expect(html).toContain('Acme, <span class="nobr">Acme-Guest</span>');
  });

  it('takes the WLAN off every device that named it when it goes', async () => {
    const wlans = await wlansOf(site.client);
    const first = wlans[0];
    await api(`/api/wlans/${first?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await detailsOf(accessPoint)).toMatchObject({ ssids: [wlans[1]?.id] });
    expect(await detailsOf(camera)).toMatchObject({ wirelessWlan: '' });
    expect(await nodeHistory(api, 'clients', site.client)).toContain(
      'wlan_removed: Acme · taken off 2 devices',
    );
    // Gone once, and gone with its client.
    await api(`/api/wlans/${first?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    await api(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const left = await env.DB.prepare('SELECT count(*) AS n FROM wlans WHERE client_id = ?1')
      .bind(site.client)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});
