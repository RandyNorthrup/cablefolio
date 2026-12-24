// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { RESOURCE_TYPES, type ResourcePage } from '../shared/schemas/resources.ts';
import { itemFixture } from '../shared/test-fixtures.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, attachmentForm, createSite, type Site } from './site.ts';

// The estate-wide Resources view against the real Worker: one table per record
// type across every client, with server-side scope, per-column filters,
// sorting, paging, and CSV export.

let cookie: string;
let api: ApiClient;
let site: Site;
let otherRoom: string;

/** One resource page, with the query string already built. */
async function page(path: string): Promise<ResourcePage> {
  return await api<ResourcePage>(`/api/resources/${path}`);
}

/** The value of one cell across the page's rows. */
function cellValues(result: ResourcePage, key: string): string[] {
  return result.rows.map((row) => row.cells[key] ?? '');
}

function filterQuery(filters: Record<string, string>): string {
  return `filters=${encodeURIComponent(JSON.stringify(filters))}`;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, {
    client: 'Harbor Dental',
    property: 'Harbor Clinic',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
  // A second room with its own device, so scope and paging have something to cut.
  const { room } = await api<{ room: { id: string } }>(
    `/api/properties/${site.property}/rooms`,
    { method: 'POST', json: { name: 'Lobby', floor: '1' } },
    HTTP_STATUS.CREATED,
  );
  otherRoom = room.id;
  await addItem(api, `/api/rooms/${otherRoom}`, 'access_point', 'Lobby AP');
  // A switch with two labeled ports, for the ports tab.
  const edge = await addItem(api, `/api/rooms/${site.room}`, 'switch', 'Edge switch', {
    portCount: 24,
    ports: [
      { number: 1, label: 'Uplink', vlan: '10', connectedTo: 'Router', poe: false },
      { number: 2, label: 'AP Lobby', vlan: '20', connectedTo: '', poe: true },
    ],
  });
  // A link not made yet between the two, a run, and a file, for those tabs.
  await api(
    `/api/clients/${site.client}/connections`,
    {
      method: 'POST',
      json: {
        a: { itemId: site.item, port: null },
        b: { itemId: edge.id, port: 1 },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        linkStatus: 'planned',
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-07',
        lengthValue: 75,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: 'Patch panel rear',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/items/${site.item}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(
        new TextEncoder().encode('site notes'),
        'notes.txt',
        'other',
        'Site notes',
        'text/plain',
      ),
    },
    HTTP_STATUS.CREATED,
  );
});

describe('GET /api/resources/:type', () => {
  it('needs a session and rejects an unknown type', async () => {
    const anonymous = await call('/api/resources/devices');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await api('/api/resources/gadgets', {}, HTTP_STATUS.NOT_FOUND);
  });

  it('answers every tab with a rows/total/page shape', async () => {
    for (const type of RESOURCE_TYPES) {
      const result = await page(type);
      expect(Array.isArray(result.rows)).toBe(true);
      expect(typeof result.total).toBe('number');
    }
  });

  it('lists clients with their summary counts and a link to each', async () => {
    const result = await page('clients');
    const harbor = result.rows.find((row) => row.cells['name'] === 'Harbor Dental');
    expect(harbor?.links['name']).toBe(`/clients/${site.client}`);
    // Two rooms, so the summary is not the empty one.
    expect(harbor?.cells['rooms']).toBe('2');
  });

  it('lists every device with where it sits, and filters by a column', async () => {
    const all = await page('devices');
    expect(cellValues(all, 'name')).toEqual(
      expect.arrayContaining(['Core switch', 'Lobby AP', 'Edge switch']),
    );
    const core = all.rows.find((row) => row.cells['name'] === 'Core switch');
    expect(core?.cells['rack']).toBe('Rack A');
    expect(core?.cells['client']).toBe('Harbor Dental');
    expect(core?.links['name']).toBe(`/items/${site.item}`);
    // The bulk edit reads which client and property each row is at.
    expect([core?.clientId, core?.propertyId]).toEqual([site.client, site.property]);

    const filtered = await page(`devices?${filterQuery({ name: 'edge' })}`);
    expect(cellValues(filtered, 'name')).toEqual(['Edge switch']);
    // A negative case: a filter that matches nothing.
    const none = await page(`devices?${filterQuery({ name: 'nonesuch' })}`);
    expect(none.rows).toEqual([]);
    expect(none.total).toBe(0);

    // A device's other MACs are a column of their own, filterable like the
    // rest.
    await api(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }] },
    });
    const byOtherMac = await page(`devices?${filterQuery({ otherMacs: 'nic 2' })}`);
    expect(byOtherMac.rows.map((row) => [row.cells['name'], row.cells['otherMacs']])).toEqual([
      ['Core switch', 'aa:bb:cc:00:00:02 (NIC 2)'],
    ]);
    const noOtherMac = await page(`devices?${filterQuery({ otherMacs: 'nic 9' })}`);
    expect(noOtherMac.rows).toEqual([]);
  });

  it('lists every rack with its client, property, room, type, and role', async () => {
    await api(`/api/racks/${site.rack}`, {
      method: 'PATCH',
      json: { kind: 'cabinet', role: 'MDF' },
    });
    const result = await page('racks');
    const rack = result.rows.find((row) => row.cells['name'] === 'Rack A');
    expect(rack?.cells['room']).toBe('Closet');
    expect(rack?.cells['property']).toBe('Harbor Clinic');
    expect(rack?.cells['client']).toBe('Harbor Dental');
    // The rack's type reads as its label, and its role as typed.
    expect(rack?.cells['kind']).toBe('Cabinet');
    expect(rack?.cells['role']).toBe('MDF');
    expect(rack?.links['room']).toBe(`/rooms/${site.room}`);
    expect(rack?.links['name']).toBe(`/racks/${site.rack}`);
  });

  it('expands a device into one row per labeled port', async () => {
    const result = await page('ports');
    const uplink = result.rows.find((row) => row.cells['label'] === 'Uplink');
    expect(uplink?.cells['device']).toBe('Edge switch');
    expect(uplink?.cells['deviceIdentifier']).toBe('SW01');
    expect(uplink?.cells['number']).toBe('1');
    expect(uplink?.cells['vlan']).toBe('10');
    expect(result.rows.filter((row) => row.cells['device'] === 'Edge switch')).toHaveLength(2);
  });

  it('keeps short IDs separate from names in all node tables, filters and CSV exports', async () => {
    const cases = [
      { type: 'clients', name: 'Harbor Dental', identifier: /^CL\d+$/u },
      { type: 'properties', name: 'Harbor Clinic', identifier: /^PR01$/u },
      { type: 'rooms', name: 'Closet', identifier: /^RM01$/u },
      { type: 'racks', name: 'Rack A', identifier: /^RK01$/u },
      { type: 'devices', name: 'Core switch', identifier: /^SW01$/u },
      { type: 'runs', name: 'D-07', identifier: /^DR01$/u },
    ];
    for (const entry of cases) {
      const result = await page(`${entry.type}?scope=client:${site.client}`);
      const row = result.rows.find(
        (candidate) => (candidate.cells['name'] ?? candidate.cells['label']) === entry.name,
      );
      expect(row?.cells['identifier']).toMatch(entry.identifier);
      expect(row?.id).not.toBe(row?.cells['identifier']);
      const query = filterQuery({ identifier: row?.cells['identifier'] ?? 'missing' });
      const filtered = await page(`${entry.type}?scope=client:${site.client}&${query}`);
      expect(filtered.rows.map((candidate) => candidate.id)).toContain(row?.id);
      const absent = await page(`${entry.type}?${filterQuery({ identifier: 'NO-SUCH-ID' })}`);
      expect(absent.rows).toEqual([]);
      const csv = await call(`/api/resources/${entry.type}/export.csv?${query}`, { cookie });
      expect(csv.status).toBe(HTTP_STATUS.OK);
      const text = await csv.text();
      expect(text).toContain('Short ID');
      expect(text).toContain(row?.cells['identifier']);
      expect(text).toContain(entry.name);
    }
  });

  it('says in words where a link and a run stand', async () => {
    const { rows } = await page('links');
    expect(rows.map((row) => [row.cells['from'], row.cells['to'], row.cells['status']])).toEqual([
      ['Core switch', 'Edge switch', 'Planned'],
    ]);
    const runs = await page('runs');
    expect(cellValues(runs, 'status')).toEqual(['Active']);
  });

  it('lists runs with a readable length', async () => {
    const result = await page('runs');
    const run = result.rows.find((row) => row.cells['label'] === 'D-07');
    expect(run?.cells['length']).toBe('75 ft');
    expect(run?.links['label']).toContain('/drops/');
    expect([run?.clientId, run?.propertyId]).toEqual([site.client, site.property]);
    // A row of a table nobody bulk-edits carries neither.
    const clients = await page('clients');
    expect(clients.rows[0]?.clientId).toBeUndefined();
  });

  it('lists files by where they hang, with the client', async () => {
    const result = await page('files');
    const file = result.rows.find((row) => row.cells['title'] === 'Site notes');
    expect(file?.cells['on']).toBe('Core switch');
    expect(file?.cells['client']).toBe('Harbor Dental');
    expect(file?.cells['type']).toBe('Text');
    // It opens where it is kept, which is not the device's first page.
    expect(file?.links).toEqual({
      on: `/items/${site.item}/files`,
      client: `/clients/${site.client}`,
    });
  });

  it('narrows to one property with the scope filter', async () => {
    const scoped = await page(`devices?scope=property:${site.property}`);
    expect(cellValues(scoped, 'name')).toEqual(expect.arrayContaining(['Core switch', 'Lobby AP']));
    // A property with no devices returns none, not everything.
    const empty = await api<{ property: { id: string } }>(
      `/api/clients/${site.client}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Empty site',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const none = await page(`devices?scope=property:${empty.property.id}`);
    expect(none.rows).toEqual([]);
  });

  it('sorts by a column both ways', async () => {
    const ascending = await page('devices?sort=name&dir=asc');
    const descending = await page('devices?sort=name&dir=desc');
    expect(ascending.rows[0]?.cells['name']).toBe('Core switch');
    expect(descending.rows[0]?.cells['name']).not.toBe('Core switch');
    expect(cellValues(ascending, 'name').toReversed()).toEqual(cellValues(descending, 'name'));
  });

  it('pages the list and reports the total', async () => {
    const first = await page('rooms?size=1&sort=name&dir=asc');
    expect(first.rows).toHaveLength(1);
    expect(first.total).toBeGreaterThanOrEqual(2);
    const second = await page('rooms?size=1&sort=name&dir=asc&page=1');
    expect(second.rows[0]?.id).not.toBe(first.rows[0]?.id);
  });
});

describe('GET /api/resources/:type/export.csv', () => {
  it('exports the matching rows as a CSV download with the column headers', async () => {
    const response = await call('/api/resources/racks/export.csv', { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    expect(response.headers.get('Content-Disposition')).toContain('resources-racks.csv');
    // The bytes begin with the UTF-8 BOM (Response.text() would strip it), so
    // Excel reads the › in a path; the text after it carries the header and rows.
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8').decode(bytes);
    expect(text).toContain('Rack');
    expect(text).toContain('Rack A');
    expect(text).toContain('Harbor Dental');
  });

  it('applies the same filters to the export', async () => {
    const response = await call(
      `/api/resources/devices/export.csv?${filterQuery({ name: 'edge' })}`,
      { cookie },
    );
    const text = await response.text();
    expect(text).toContain('Edge switch');
    expect(text).not.toContain('Core switch');
  });

  it('carries only the chosen columns by heading, in order, and refuses an unknown one', async () => {
    const response = await call('/api/resources/racks/export.csv?columns=Client,Rack', { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const text = await response.text();
    const [header] = text.split(/\r?\n/u);
    expect(header).toBe('Client,Rack');
    const unknown = await call('/api/resources/racks/export.xlsx?columns=Rack,Color', { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await unknown.json()).toMatchObject({ message: 'No such column: Color' });
  });
});

// The racks list says how full each rack is, in the same words and the same
// bands the floor plan colors a room with.
describe('rack capacity on the racks list', () => {
  it('reads the units in use and the PoE budget, and says nothing about what was never set', async () => {
    const built = await createSite(api, { client: 'Capacity Co', room: 'Riser', rack: 'Rack C' });
    // The fixture's rack already holds one 1U device; a 2U switch beside it
    // takes 3 of 4U, and the switch draws 30 of the 60 W it budgets.
    await env.DB.prepare('UPDATE racks SET units = 4 WHERE id = ?1').bind(built.rack).run();
    await api(
      `/api/racks/${built.rack}/items`,
      {
        method: 'POST',
        json: {
          ...itemFixture(crypto.randomUUID(), 'switch'),
          name: 'Core',
          units: 2,
          details: {
            portCount: 2,
            poeBudgetWatts: 60,
            ports: [
              { number: 1, label: '', vlan: '', connectedTo: '', poe: true, poeWatts: 20 },
              { number: 2, label: '', vlan: '', connectedTo: '', poe: true, poeWatts: 10 },
            ],
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const page = await api<{
      rows: { id: string; cells: Record<string, string>; bands?: Record<string, string> }[];
    }>('/api/resources/racks?perPage=200');
    const row = page.rows.find((entry) => entry.id === built.rack);
    expect(row?.cells['used']).toBe('3 of 4U');
    expect(row?.cells['poe']).toBe('30 of 60 W');
    // 3 of 4U is past the "filling up" threshold; 30 of 60 W is only half.
    expect(row?.bands?.['used']).toBe('busy');
    expect(row?.bands?.['poe']).toBe('light');

    // A rack whose height was never set reads an em dash and takes no band:
    // not knowing how big a thing is is not the same as it being empty.
    const unsized = await createSite(api, { client: 'Unsized Co', rack: 'Mystery' });
    const second = await api<{
      rows: { id: string; cells: Record<string, string>; bands?: Record<string, string> }[];
    }>('/api/resources/racks?perPage=200');
    const blank = second.rows.find((entry) => entry.id === unsized.rack);
    expect(blank?.cells['used']).toBe('—');
    expect(blank?.cells['poe']).toBe('—');
    expect(blank?.bands?.['used']).toBeUndefined();
  });
});

// B14: a name's digits read as a number, so run 2 comes before run 10 — in
// the table's own order and when a column is sorted — and an address ending
// .9 before one ending .10; a MAC address, whose digits are hexadecimal,
// sorts as written.
describe('natural order on the Resources tables', () => {
  it('works out how full every rack is, past the hundred values D1 binds', async () => {
    const built = await createSite(api, { client: 'Many Racks Co', room: 'Hall', rack: 'Row 0' });
    const more = 120;
    for (let index = 1; index <= more; index += 1) {
      await api(
        `/api/rooms/${built.room}/racks`,
        {
          method: 'POST',
          json: { name: `Row ${String(index)}`, units: 42, depth: '', mountType: 'cabinet' },
        },
        HTTP_STATUS.CREATED,
      );
    }
    const result = await page(`racks?scope=client:${built.client}`);
    expect(result.total).toBe(more + 1);
    expect(result.rows.find((row) => row.cells['name'] === 'Row 1')?.cells['used']).toMatch(/^0/u);
  });

  it('puts run 2 before run 10, by default and by the label column, both ways', async () => {
    const built = await createSite(api, { client: 'Natural Co', property: 'Natural site' });
    for (const label of ['Office run 10', 'Office run 2', 'Office run 1']) {
      await api(
        `/api/rooms/${built.room}/drops`,
        {
          method: 'POST',
          json: {
            label,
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
    }
    const natural = ['Office run 1', 'Office run 2', 'Office run 10'];
    const scope = `scope=client:${built.client}`;
    // The order a character-by-character compare gives, which must not come back.
    const lexical = ['Office run 1', 'Office run 10', 'Office run 2'];
    const byDefault = cellValues(await page(`runs?${scope}`), 'label');
    expect(byDefault).toEqual(natural);
    expect(byDefault).not.toEqual(lexical);
    expect(cellValues(await page(`runs?${scope}&sort=label&dir=asc`), 'label')).toEqual(natural);
    expect(cellValues(await page(`runs?${scope}&sort=label&dir=desc`), 'label')).toEqual(
      natural.toReversed(),
    );
  });

  it('sorts addresses by their numbers and MAC addresses as written', async () => {
    const built = await createSite(api, { client: 'Address Co', item: 'Host nine' });
    const ten = await addItem(api, `/api/rooms/${built.room}`, 'computer', 'Host ten');
    await api(`/api/items/${built.item}`, {
      method: 'PATCH',
      json: { ipAddress: '10.0.0.9', macAddress: '02:00:00:00:00:09' },
    });
    await api(`/api/items/${ten.id}`, {
      method: 'PATCH',
      json: { ipAddress: '10.0.0.10', macAddress: '02:00:00:00:00:0A' },
    });
    const scope = `scope=client:${built.client}`;
    const byIp = await page(`devices?${scope}&sort=ip&dir=asc`);
    expect(cellValues(byIp, 'ip')).toEqual(['10.0.0.9', '10.0.0.10']);
    // Read as decimal, "0A" is a 0 and sorts before "09"; as hexadecimal it is ten.
    const byMac = await page(`devices?${scope}&sort=mac&dir=asc`);
    expect(cellValues(byMac, 'name')).toEqual(['Host nine', 'Host ten']);
  });
});

// B21: a contact's number and address are links in the table, as on the card.
describe('contact links on the contacts list', () => {
  it('links a phone number to call and an email address to write to', async () => {
    const built = await createSite(api, { client: 'Contact Co' });
    await api(
      `/api/clients/${built.client}/contacts`,
      {
        method: 'POST',
        json: { name: 'Pat Doe', role: '', phone: '555 0101', email: 'pat@example.com' },
      },
      HTTP_STATUS.CREATED,
    );
    await api(
      `/api/clients/${built.client}/contacts`,
      { method: 'POST', json: { name: 'No Way', role: '', phone: '', email: '' } },
      HTTP_STATUS.CREATED,
    );
    const result = await page(`contacts?scope=client:${built.client}`);
    const pat = result.rows.find((row) => row.cells['name'] === 'Pat Doe');
    expect(pat?.links['phone']).toBe('tel:5550101');
    expect(pat?.links['email']).toBe('mailto:pat@example.com');
    // A blank number or address is no link at all.
    const none = result.rows.find((row) => row.cells['name'] === 'No Way');
    expect(none?.links['phone']).toBeUndefined();
    expect(none?.links['email']).toBeUndefined();
  });
});
