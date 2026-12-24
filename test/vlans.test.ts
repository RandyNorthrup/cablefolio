// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, VLAN_NAME_MAX_LENGTH, VLAN_TAG_MAX } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Change } from '../shared/schemas/history.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { ExportBody } from '../worker/db/export.ts';

// The VLAN and subnet table against the real Worker: one table per client,
// narrowed to a property when the row is one property's own, a tag that cannot
// appear twice in scope, shapes the schema checks, every write a change-history
// entry on the node it belongs to, found by search, in the export and the
// report, and gone with the node.

let api: ApiClient;
let site: Site;
let other: Site;

const ROW = {
  subnet: '',
  gateway: '',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
};

async function vlansOf(propertyId: string): Promise<Vlan[]> {
  const { vlans } = await api<{ vlans: Vlan[] }>(`/api/properties/${propertyId}/vlans`);
  return vlans;
}

/** Each row as "tag · name", in list order. */
async function table(propertyId: string): Promise<string[]> {
  const vlans = await vlansOf(propertyId);
  return vlans.map((vlan) => `${String(vlan.tag)} · ${vlan.name}`);
}

async function addVlan(
  propertyId: string,
  input: Partial<Vlan> & { readonly tag: number; readonly name: string },
): Promise<Vlan> {
  const { vlan } = await api<{ vlan: Vlan }>(
    `/api/properties/${propertyId}/vlans`,
    { method: 'POST', json: { ...ROW, ...input } },
    HTTP_STATUS.CREATED,
  );
  return vlan;
}

/** A VLAN the whole client shares. */
async function addClientVlan(
  clientId: string,
  input: Partial<Vlan> & { readonly tag: number; readonly name: string },
): Promise<Vlan> {
  const { vlan } = await api<{ vlan: Vlan }>(
    `/api/clients/${clientId}/vlans`,
    { method: 'POST', json: { ...ROW, ...input } },
    HTTP_STATUS.CREATED,
  );
  return vlan;
}

async function find(query: string): Promise<SearchResponse> {
  return await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
}

/** The id of the property's row with that tag, or a failure naming the tag. */
async function idOfTag(propertyId: string, tag: number): Promise<string> {
  const vlans = await vlansOf(propertyId);
  const found = vlans.find((vlan) => vlan.tag === tag);
  if (found === undefined) {
    throw new Error(`no VLAN ${String(tag)} on that property`);
  }
  return found.id;
}

async function vlanCount(): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM vlans').first<{ n: number }>();
  return row?.n ?? 0;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Vlan Co', property: 'Harbor Clinic' });
  other = await createSite(api, { client: 'Other Co', property: 'Elsewhere' });
});

describe('the VLAN table of a property', () => {
  it('needs a session, a property that exists, and a tag, name, subnet, and gateway it accepts', async () => {
    const anonymous = await call(`/api/properties/${site.property}/vlans`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    // A client id under /properties is not a property.
    const wrongKind = await api<{ error: string }>(
      `/api/properties/${site.client}/vlans`,
      {},
      HTTP_STATUS.NOT_FOUND,
    );
    expect(wrongKind.error).toBe(API_ERROR.NOT_FOUND);
    for (const [body, path] of [
      [{ ...ROW, tag: 0, name: 'Untagged' }, 'tag'],
      [{ ...ROW, tag: VLAN_TAG_MAX + 1, name: 'Reserved' }, 'tag'],
      [{ ...ROW, tag: 20, name: '  ' }, 'name'],
      [{ ...ROW, tag: 20, name: 'x'.repeat(VLAN_NAME_MAX_LENGTH + 1) }, 'name'],
      [{ ...ROW, tag: 20, name: 'Cameras', subnet: '10.0.20.0' }, 'subnet'],
      [{ ...ROW, tag: 20, name: 'Cameras', subnet: '10.0.20.0/33' }, 'subnet'],
      [{ ...ROW, tag: 20, name: 'Cameras', gateway: '10.0.20.1/24' }, 'gateway'],
    ] as const) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/properties/${site.property}/vlans`,
        { method: 'POST', json: body },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual([path]);
    }
    expect(await vlansOf(site.property)).toEqual([]);
  });

  it('adds rows to one property, trimmed, and lists them by tag', async () => {
    const cameras = await addVlan(site.property, {
      tag: 20,
      name: '  Cameras ',
      subnet: '10.0.20.0/24',
      gateway: '10.0.20.1',
      purpose: ' Door cameras and the NVR ',
    });
    expect(cameras).toMatchObject({
      propertyId: site.property,
      tag: 20,
      name: 'Cameras',
      subnet: '10.0.20.0/24',
      gateway: '10.0.20.1',
      purpose: 'Door cameras and the NVR',
      sortOrder: 0,
    });
    await addVlan(site.property, { tag: 10, name: 'Staff' });
    await addVlan(site.property, { tag: 30, name: 'Guest Wi-Fi', subnet: '10.0.30.0/24' });
    // Lowest tag first, whatever order they were added in.
    expect(await table(site.property)).toEqual(['10 · Staff', '20 · Cameras', '30 · Guest Wi-Fi']);
    // Each property has its own table; the same tag elsewhere is another VLAN.
    expect(await vlansOf(other.property)).toEqual([]);
    await addVlan(other.property, { tag: 20, name: 'Cameras' });
    expect(await table(other.property)).toEqual(['20 · Cameras']);
  });

  it('refuses a tag the property already has, from a create and from an edit', async () => {
    const clash = await api<{ error: string; message: string }>(
      `/api/properties/${site.property}/vlans`,
      { method: 'POST', json: { ...ROW, tag: 20, name: 'Cameras again' } },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.error).toBe(API_ERROR.CONFLICT);
    expect(clash.message).toContain('20');
    const staff = await idOfTag(site.property, 10);
    await api(`/api/vlans/${staff}`, { method: 'PATCH', json: { tag: 20 } }, HTTP_STATUS.CONFLICT);
    // Its own tag is not a clash with itself, and a free tag moves.
    await api(`/api/vlans/${staff}`, { method: 'PATCH', json: { tag: 10 } });
    await api(`/api/vlans/${staff}`, { method: 'PATCH', json: { tag: 11 } });
    expect(await table(site.property)).toEqual(['11 · Staff', '20 · Cameras', '30 · Guest Wi-Fi']);
    await api(`/api/vlans/${staff}`, { method: 'PATCH', json: { tag: 10 } });
  });

  it('edits a row, refusing a shape it will not store', async () => {
    const guest = await idOfTag(site.property, 30);
    const { vlan } = await api<{ vlan: Vlan }>(`/api/vlans/${guest}`, {
      method: 'PATCH',
      json: { gateway: '10.0.30.1', purpose: 'Guests and the vending machine' },
    });
    expect(vlan).toMatchObject({
      tag: 30,
      name: 'Guest Wi-Fi',
      subnet: '10.0.30.0/24',
      gateway: '10.0.30.1',
    });
    await api(
      `/api/vlans/${guest}`,
      { method: 'PATCH', json: { subnet: 'the guest network' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      '/api/vlans/00000000-0000-4000-8000-000000000000',
      { method: 'PATCH', json: { name: 'Nowhere' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('records every write in the history of the property and its client, field by field', async () => {
    const cameras = await idOfTag(site.property, 20);
    await api(`/api/vlans/${cameras}`, {
      method: 'PATCH',
      json: { subnet: '10.0.21.0/24', purpose: 'Cameras and the NVR' },
    });
    const { changes } = await api<{ changes: Change[] }>(
      `/api/properties/${site.property}/history`,
    );
    const [edit] = changes;
    expect(edit).toMatchObject({
      action: 'vlan_edited',
      nodeType: 'property',
      nodeId: site.property,
      summary: '20 · Cameras: Subnet, Purpose',
    });
    expect(edit?.fields).toEqual([
      { label: 'Subnet', before: '10.0.20.0/24', after: '10.0.21.0/24' },
      { label: 'Purpose', before: 'Door cameras and the NVR', after: 'Cameras and the NVR' },
    ]);
    const property = await nodeHistory(api, 'properties', site.property);
    expect(property).toContain('vlan_added: 20 · Cameras');
    expect(property).toContain('vlan_added: 10 · Staff');
    // The client above sees its property's table change.
    expect(await nodeHistory(api, 'clients', site.client)).toContain(
      'vlan_edited: 20 · Cameras: Subnet, Purpose',
    );
    // A patch that changes nothing records nothing.
    const before = property.length;
    await api(`/api/vlans/${cameras}`, {
      method: 'PATCH',
      json: { subnet: '10.0.21.0/24' },
    });
    expect(await nodeHistory(api, 'properties', site.property)).toHaveLength(before);
  });

  it('finds a property by a VLAN name, subnet, purpose, or tag, saying which', async () => {
    const byName = await find('guest wi-fi');
    expect(byName.results).toEqual([
      {
        type: 'property',
        id: site.property,
        name: 'Harbor Clinic',
        matched: 'VLAN 30 · Guest Wi-Fi',
        path: [{ type: 'client', id: site.client, name: 'Vlan Co', identifier: 'CL01' }],
        archived: false,
        // The part of the property its VLANs are in.
        href: `/properties/${site.property}/network`,
      },
    ]);
    const bySubnet = await find('10.0.21.0/24');
    expect(bySubnet.results.map((result) => result.matched)).toEqual([
      'VLAN 20 · Cameras · subnet 10.0.21.0/24',
    ]);
    const byPurpose = await find('vending machine');
    expect(byPurpose.results.map((result) => result.matched)).toEqual([
      'VLAN 30 · Guest Wi-Fi · purpose Guests and the vending machine',
    ]);
    // "VLAN 20" names the tag on both properties that carry it, lowest tag first.
    const byTag = await find('VLAN 20');
    expect(byTag.results.map((result) => [result.name, result.matched])).toEqual(
      expect.arrayContaining([
        ['Harbor Clinic', 'VLAN 20 · Cameras'],
        ['Elsewhere', 'VLAN 20 · Cameras'],
      ]),
    );
    const noSuchTag = await find('4094');
    expect(noSuchTag.results).toEqual([]);
  });

  it('tables the property’s VLANs in its report', async () => {
    const response = await call(`/api/properties/${site.property}/report`, {
      cookie: await login(),
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const html = await response.text();
    expect(html).toContain('<p class="meta">VLANs</p>');
    expect(html).toContain('<td data-label="Name">Guest <span class="nobr">Wi-Fi</span></td>');
    expect(html).toContain('<td data-label="Subnet">10.0.21.0/24</td>');
    // Another client's report does not carry this property's table.
    const elsewhere = await call(`/api/clients/${other.client}/report`, { cookie: await login() });
    expect(await elsewhere.text()).not.toContain('Guest Wi-Fi');
  });

  it('exports every VLAN as a row of its own table', async () => {
    const body = await api<ExportBody>('/api/export');
    expect(body.tables.vlans.map((row) => row['name'])).toEqual(
      expect.arrayContaining(['Staff', 'Cameras', 'Guest Wi-Fi']),
    );
    expect(body.tables.vlans.find((row) => row['name'] === 'Guest Wi-Fi')).toMatchObject({
      propertyId: site.property,
      tag: 30,
      subnet: '10.0.30.0/24',
      gateway: '10.0.30.1',
    });
  });

  it('removes a row once, and goes with the property', async () => {
    const staff = await idOfTag(site.property, 10);
    await api(`/api/vlans/${staff}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await api<{ error: string }>(
      `/api/vlans/${staff}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(gone.error).toBe(API_ERROR.NOT_FOUND);
    expect(await table(site.property)).toEqual(['20 · Cameras', '30 · Guest Wi-Fi']);
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'vlan_removed: 10 · Staff',
    );

    const before = await vlanCount();
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await vlanCount()).toBe(before - 2);
    // The other property's table is untouched.
    expect(await table(other.property)).toEqual(['20 · Cameras']);
  });
});

describe('a VLAN the whole client shares', () => {
  let shared: Site;
  let second = '';

  beforeAll(async () => {
    shared = await createSite(api, { client: 'Shared Co', property: 'North Site' });
    const { property } = await api<{ property: { id: string } }>(
      `/api/clients/${shared.client}/properties`,
      {
        method: 'POST',
        json: {
          name: 'South Site',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    second = property.id;
  });

  it('is offered on every property of its client, above that property’s own rows', async () => {
    const voice = await addClientVlan(shared.client, {
      tag: 40,
      name: 'Voice',
      subnet: '10.0.40.0/24',
      notes: 'One VLAN for every site',
    });
    expect(voice).toMatchObject({
      clientId: shared.client,
      propertyId: null,
      notes: 'One VLAN for every site',
    });
    await addVlan(shared.property, { tag: 50, name: 'North cameras' });
    // Both properties see the shared row; only the north site sees its own.
    expect(await table(shared.property)).toEqual(['40 · Voice', '50 · North cameras']);
    expect(await table(second)).toEqual(['40 · Voice']);
    // The client's own list holds every row, shared first.
    const { vlans } = await api<{ vlans: Vlan[] }>(`/api/clients/${shared.client}/vlans`);
    expect(vlans.map((vlan) => [vlan.tag, vlan.propertyId])).toEqual([
      [40, null],
      [50, shared.property],
    ]);
  });

  it('refuses a tag a property would then hold twice, in either direction', async () => {
    // The client already shares 40, so no property of it may add 40.
    const clash = await api<{ message: string }>(
      `/api/properties/${second}/vlans`,
      { method: 'POST', json: { ...ROW, tag: 40, name: 'Voice again' } },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.message).toContain('40');
    // And a property already holds 50, so the client may not share 50.
    await api(
      `/api/clients/${shared.client}/vlans`,
      { method: 'POST', json: { ...ROW, tag: 50, name: 'Cameras everywhere' } },
      HTTP_STATUS.CONFLICT,
    );
    // The same tag at two properties of one client is still two VLANs.
    await addVlan(second, { tag: 50, name: 'South cameras' });
    expect(await table(second)).toEqual(['40 · Voice', '50 · South cameras']);
  });

  it('records its writes on the client, and reads on one page of its own', async () => {
    const { vlans } = await api<{ vlans: Vlan[] }>(`/api/clients/${shared.client}/vlans`);
    const voice = vlans.find((vlan) => vlan.tag === 40);
    expect(voice).toBeDefined();
    await api(`/api/vlans/${voice?.id ?? ''}`, { method: 'PATCH', json: { purpose: 'Handsets' } });
    expect(await nodeHistory(api, 'clients', shared.client)).toContain(
      'vlan_edited: 40 · Voice: Purpose',
    );
    const one = await api<{ vlan: Vlan }>(`/api/vlans/${voice?.id ?? ''}`);
    expect(one.vlan).toMatchObject({ tag: 40, purpose: 'Handsets', propertyId: null });
    await api('/api/vlans/00000000-0000-4000-8000-000000000000', {}, HTTP_STATUS.NOT_FOUND);
  });

  it('stays when one property goes, and goes with its client', async () => {
    await api(`/api/properties/${second}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await table(shared.property)).toEqual(['40 · Voice', '50 · North cameras']);
    const before = await vlanCount();
    await api(`/api/clients/${shared.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await vlanCount()).toBe(before - 2);
  });
});
