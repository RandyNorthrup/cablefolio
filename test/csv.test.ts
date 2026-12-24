// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { readZipStored, zipEntryText } from '../shared/zip.ts';
import { TEST_ORIGIN } from './fixtures.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, createPanelSite, type PanelSite } from './site.ts';
import type { Item } from '../shared/schemas/item.ts';

// The CSV downloads against the real Worker: the equipment list of a
// client or a property (rack parts and unplaced inventory included), the
// cable schedule, and the labels rows with each node's address. Every cell
// is escaped and formula-safe, the file names the node, and the routes
// need a session and 404 an unknown node.

/** UTF-8's byte-order mark, which `Response.text()` would strip before it could be seen. */
const BOM_BYTES = [0xef, 0xbb, 0xbf];

let cookie = '';
let api: ApiClient;
let built: PanelSite;
let spare: Item;

/** The file's lines without the byte-order mark or the trailing CRLF. */
async function csvLines(
  path: string,
): Promise<{ status: number; lines: string[]; response: Response }> {
  const response = await call(path, { cookie });
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect(bytes.slice(0, BOM_BYTES.length)).toEqual(Uint8Array.from(BOM_BYTES));
  const text = new TextDecoder().decode(bytes.slice(BOM_BYTES.length));
  return {
    status: response.status,
    lines: text.split('\r\n').filter((line) => line !== ''),
    response,
  };
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  built = await createPanelSite(api, {
    client: 'CSV, Ltd',
    property: 'Clinic',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
  await api(`/api/items/${built.site.item}`, {
    method: 'PATCH',
    json: {
      make: 'Ubiquiti',
      serial: '=SUM(A1)',
      ipAddress: '10.0.0.2',
      // Two other MACs, one naming its port, in their own column.
      extraMacs: [
        { mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' },
        { mac: 'aa:bb:cc:00:00:03', label: '' },
      ],
    },
  });
  await addItem(api, `/api/racks/${built.site.rack}`, 'shelf', 'Shelf 1', { sizeU: 1 });
  const { item } = await api<{ item: Item }>(
    `/api/properties/${built.site.property}/items`,
    {
      method: 'POST',
      json: {
        type: 'camera',
        name: 'Spare cam',
        make: '',
        model: '',
        serial: '',
        ipAddress: '',
        macAddress: '',
        firmware: '',
        locationNote: '',
        details: {},
        extras: [],
      },
    },
    HTTP_STATUS.CREATED,
  );
  spare = item;
  await api(
    `/api/rooms/${built.office.id}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-01',
        lengthValue: 45,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: { type: 'item', id: built.panel.id, port: 3 },
        toNode: { type: 'item', id: built.ap.id, port: null },
        color: 'green',
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${built.office.id}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-02, spare',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'fiber_os2',
        terminationType: 'lc',
        fromLocationText: 'Under the floor',
        fromNode: null,
        status: 'spare',
      },
    },
    HTTP_STATUS.CREATED,
  );
});

describe('the same tables as Excel workbooks', () => {
  it('answers equipment.xlsx with a workbook holding the CSV’s rows, text kept as text', async () => {
    const response = await call(`/api/clients/${built.site.client}/equipment.xlsx`, {
      cookie,
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-equipment.xlsx"',
    );
    const entries = readZipStored(new Uint8Array(await response.arrayBuffer()));
    const sheet = zipEntryText(entries, 'xl/worksheets/sheet1.xml') ?? '';
    expect(sheet).toContain('<t xml:space="preserve">Core switch</t>');
    // The serial that starts like a formula is the text it is, with no apostrophe.
    expect(sheet).toContain('<t xml:space="preserve">=SUM(A1)</t>');
    expect(sheet).not.toContain("'=SUM");
    expect(zipEntryText(entries, 'xl/workbook.xml')).toContain('name="equipment"');
    for (const path of [
      `/api/properties/${built.site.property}/drops.xlsx`,
      `/api/properties/${built.site.property}/panels.xlsx`,
      `/api/properties/${built.site.property}/labels.xlsx`,
    ]) {
      const table = await call(path, { cookie });
      expect([path, table.status]).toEqual([path, HTTP_STATUS.OK]);
      expect(readZipStored(new Uint8Array(await table.arrayBuffer())).length).toBeGreaterThan(5);
    }
    // A workbook needs a session like the CSV does.
    const anonymous = await call(`/api/clients/${built.site.client}/equipment.xlsx`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});

describe('column pick and order', () => {
  it('answers only the named columns, in that order, in either format', async () => {
    const { status, lines } = await csvLines(
      `/api/clients/${built.site.client}/equipment.csv?columns=name,serial`,
    );
    expect(status).toBe(HTTP_STATUS.OK);
    const [header, ...rows] = lines;
    expect(header).toBe('name,serial');
    expect(rows.some((row) => row.startsWith('Core switch,'))).toBe(true);
    expect(rows.some((row) => row.includes('Switch'))).toBe(false);
    const workbook = await call(
      `/api/properties/${built.site.property}/drops.xlsx?columns=status,label`,
      { cookie },
    );
    expect(workbook.status).toBe(HTTP_STATUS.OK);
    const sheet =
      zipEntryText(
        readZipStored(new Uint8Array(await workbook.arrayBuffer())),
        'xl/worksheets/sheet1.xml',
      ) ?? '';
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">status</t>');
    expect(sheet).toContain('<c r="B1" t="inlineStr" s="1"><is><t xml:space="preserve">label</t>');
    expect(sheet).not.toContain('<c r="C1"');
  });

  it('refuses a column that does not exist, by name', async () => {
    const response = await call(
      `/api/properties/${built.site.property}/labels.csv?columns=kind,color`,
      { cookie },
    );
    expect(response.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await response.json()).toMatchObject({ message: 'No such column: color' });
  });
});

describe('equipment.csv', () => {
  it('lists every item of a client with its place, rack parts and unplaced inventory too', async () => {
    const { status, lines, response } = await csvLines(
      `/api/clients/${built.site.client}/equipment.csv`,
    );
    expect(status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-equipment.csv"',
    );
    expect(lines[0]).toBe(
      'property,type,name,make,model,serial,ip,mac,other macs,firmware,room,rack,short ID',
    );
    expect(lines).toContain(
      `Clinic,Switch,Core switch,Ubiquiti,,'=SUM(A1),10.0.0.2,,"aa:bb:cc:00:00:02 (NIC 2), aa:bb:cc:00:00:03",,Closet,Rack A,SW01`,
    );
    expect(lines).toContain('Clinic,Patch panel,Panel A,,,,,,,,Closet,Rack A,PP01');
    expect(lines).toContain('Clinic,Shelf,Shelf 1,,,,,,,,Closet,Rack A,SHF01');
    expect(lines).toContain('Clinic,Access point,AP,,,,,,,,Office,,AP01');
    expect(lines).toContain('Clinic,Camera,Spare cam,,,,,,,,,,CAM01');
    expect(lines).toHaveLength(6);
  });

  it('scopes to one property and names the file after it', async () => {
    await api(
      `/api/clients/${built.site.client}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Warehouse',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const whole = await csvLines(`/api/clients/${built.site.client}/equipment.csv`);
    expect(whole.lines).toHaveLength(6);
    const { lines, response } = await csvLines(
      `/api/properties/${built.site.property}/equipment.csv`,
    );
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-Clinic-equipment.csv"',
    );
    expect(lines).toHaveLength(6);
    expect(lines.every((line, index) => index === 0 || line.startsWith('Clinic,'))).toBe(true);
    expect(spare.roomId).toBeNull();
  });
});

describe('drops.csv', () => {
  it('writes the cable schedule with both ends named and the cells escaped', async () => {
    const { lines, response } = await csvLines(`/api/properties/${built.site.property}/drops.csv`);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-Clinic-schedule.csv"',
    );
    expect(lines).toEqual([
      'label,room,from,to,port,cable type,termination,length,unit,color,status,short ID',
      'D-01,Office,Panel A,AP,3,Cat6,Keystone,45,ft,green,active,DR01',
      '"D-02, spare",Office,Under the floor,,,"Fiber, single-mode (OS2)",LC,,,,spare,DR02',
    ]);
  });
});

describe('panels.csv', () => {
  it('writes the patch schedule: each landed position, its far end, cable, and state', async () => {
    const { lines, response } = await csvLines(`/api/properties/${built.site.property}/panels.csv`);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-Clinic-panels.csv"',
    );
    expect(lines[0]).toBe('panel,place,position,state,rear (run),front (patch),cable,tested');
    // The run D-01 lands on Panel A port 3 and reaches the AP; nothing is
    // patched at the front, so the position is patched on one side only.
    const row = lines.find((line) => line.startsWith('Panel A,'));
    expect(row).toBeDefined();
    expect(row).toContain(',3,Patched one side,');
    expect(row).toContain('AP (D-01)');
    expect(row).toContain('Cat6');
  });
});

describe('labels.csv', () => {
  it('lists the labels page rows with the address each code opens', async () => {
    const { lines, response } = await csvLines(`/api/properties/${built.site.property}/labels.csv`);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="CSV-Ltd-Clinic-labels.csv"',
    );
    expect(lines).toEqual([
      'kind,name,type,path,url',
      // The property's own sticker and one per room lead the file, so a
      // technician scans the room and then the device inside it.
      `property,Clinic,Business,,${TEST_ORIGIN}/share/tag/properties/${built.site.property}`,
      expect.stringMatching(
        /^room,Closet,Room,Clinic,http:\/\/localhost\/share\/tag\/rooms\/[0-9a-f-]+$/u,
      ),
      `rack,Rack A,Rack,Clinic › Closet,${TEST_ORIGIN}/share/tag/racks/${built.site.rack}`,
      `device,Core switch,Switch,Clinic › Closet › Rack A,${TEST_ORIGIN}/share/tag/items/${built.site.item}`,
      `panel,Panel A,Patch panel,Clinic › Closet › Rack A,${TEST_ORIGIN}/share/tag/items/${built.panel.id}`,
      expect.stringMatching(
        /^room,Office,Room,Clinic,http:\/\/localhost\/share\/tag\/rooms\/[0-9a-f-]+$/u,
      ),
      `device,AP,Access point,Clinic › Office,${TEST_ORIGIN}/share/tag/items/${built.ap.id}`,
      expect.stringMatching(
        /^run,D-01,Cat6,Clinic › Office,http:\/\/localhost\/share\/tag\/drops\/[0-9a-f-]+$/u,
      ),
      expect.stringMatching(/^run,"D-02, spare","Fiber, single-mode \(OS2\)",Clinic › Office,/u),
    ]);
    // The shelf is a rack part, not a thing to label; the unplaced camera has no place yet.
    expect(lines.some((line) => line.includes('Shelf 1'))).toBe(false);
    expect(lines.some((line) => line.includes('Spare cam'))).toBe(false);
  });
});

describe('every CSV route', () => {
  it('needs a session and 404s an unknown node', async () => {
    for (const path of [
      `/api/clients/${built.site.client}/equipment.csv`,
      `/api/properties/${built.site.property}/drops.csv`,
      `/api/properties/${built.site.property}/panels.csv`,
      `/api/properties/${built.site.property}/labels.csv`,
    ]) {
      const anonymous = await call(path);
      expect([path, anonymous.status]).toEqual([path, HTTP_STATUS.UNAUTHORIZED]);
    }
    const missing = crypto.randomUUID();
    for (const path of [
      `/api/clients/${missing}/equipment.csv`,
      `/api/properties/${missing}/equipment.csv`,
      `/api/properties/${missing}/drops.csv`,
      `/api/properties/${missing}/panels.csv`,
      `/api/properties/${missing}/labels.csv`,
    ]) {
      const unknown = await call(path, { cookie });
      expect([path, unknown.status]).toEqual([path, HTTP_STATUS.NOT_FOUND]);
    }
    // The schedule and the labels are per property, never per client.
    const client = await call(`/api/clients/${built.site.client}/drops.csv`, { cookie });
    expect(client.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});
