// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { addItem, createSite, nodeHistory, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { CableReading } from '../shared/schemas/cable-reading.ts';
import type { PropertyImportKind, PropertyImportResult } from '../shared/schemas/import.ts';
import type { Rack } from '../shared/schemas/rack.ts';
import type { Room } from '../shared/schemas/room.ts';

// A property's rooms, racks, cable runs, and links from a spreadsheet, against
// the real Worker: names resolved to what the property holds, choices read by
// label or key, numbers as numbers, each row through the form's own rules with
// its history row, the rows that cannot be placed skipped with the reason, and
// the property's history summing up.

let api: ApiClient;
let site: Site;
let office: Room;

async function importInto(
  kind: PropertyImportKind,
  rows: readonly unknown[],
  expected: number = HTTP_STATUS.OK,
): Promise<PropertyImportResult> {
  return await api<PropertyImportResult>(
    `/api/properties/${site.property}/import`,
    { method: 'POST', json: { kind, rows } },
    expected,
  );
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, {
    client: 'Seed Co',
    property: 'Depot',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
});

describe('POST /api/properties/:id/import', () => {
  it('adds rooms, nested by name, and skips a duplicate, an unknown parent, and an unknown space', async () => {
    const result = await importInto('rooms', [
      { name: 'Office', floor: '1' },
      { name: 'Nook', parent: 'office', spaceType: 'External' },
      { name: 'Closet' },
      { name: 'Attic', parent: 'Nowhere' },
      { name: 'Yard', spaceType: 'outside' },
    ]);
    expect(result.created).toBe(2);
    expect(result.nodes.map((node) => node.name)).toEqual(['Office', 'Nook']);
    expect(result.skipped).toEqual([
      { index: 2, reason: 'A room called "Closet" is already there' },
      { index: 3, reason: 'No room called "Nowhere" in this property' },
      { index: 4, reason: 'Unknown space "outside"' },
    ]);
    const { rooms } = await api<{ rooms: Room[] }>(`/api/properties/${site.property}`);
    const added = rooms.find((room) => room.name === 'Office');
    if (added === undefined) {
      throw new Error('Office was not added');
    }
    office = added;
    expect(office.floor).toBe('1');
    const { rooms: inside } = await api<{ rooms: Room[] }>(`/api/rooms/${office.id}`);
    expect(inside.map((room) => [room.name, room.spaceType, room.parentRoomId])).toEqual([
      ['Nook', 'external', office.id],
    ]);
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'import_completed: 2 rooms from a spreadsheet; 3 rows skipped',
    );
  });

  it('adds racks into the rooms they name, with height and form factor, and skips what it cannot place', async () => {
    const result = await importInto('racks', [
      { name: 'Rack B', room: 'Office', units: '12', kind: 'Wall-mount', mountType: 'Wall' },
      { name: 'Rack A', room: 'Closet' },
      { name: 'Rack C', room: 'Garage' },
      { name: 'Rack D', room: 'Office', units: 'twelve' },
    ]);
    expect(result.created).toBe(1);
    expect(result.skipped.map((skip) => skip.reason)).toEqual([
      'A rack called "Rack A" is already in Closet',
      'No room called "Garage" in this property',
      'Height "twelve" is not a number',
    ]);
    const { racks } = await api<{ racks: Rack[] }>(`/api/rooms/${office.id}`);
    expect(racks.map((rack) => [rack.name, rack.units, rack.kind, rack.mountType])).toEqual([
      ['Rack B', 12, 'wall_mount', 'Wall'],
    ]);
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'import_completed: 1 rack from a spreadsheet; 3 rows skipped',
    );
  });

  it('adds cable runs with both ends found by name and the choices read by label, skipping an unknown end or a taken cable ID', async () => {
    const result = await importInto('drops', [
      {
        label: 'D-01',
        room: 'Office',
        cableId: 'CBL-9',
        cableType: 'Cat6a',
        terminationType: 'keystone',
        lengthValue: '25',
        lengthUnit: 'm',
        fromLocationText: 'Ceiling',
        from: 'Rack A',
        to: 'Core switch',
        color: 'Blue',
        status: 'Spare',
      },
      { label: 'D-02', room: 'Office', to: 'Ghost' },
      { label: 'D-03', room: 'Office', cableId: 'CBL-9' },
      { label: 'D-04', room: 'Office', lengthValue: 'long' },
    ]);
    expect(result.skipped.map((skip) => skip.reason)).toEqual([
      'No device, rack, or room called "Ghost" in this property',
      'The cable ID CBL-9 is already used in this property',
      'Length "long" is not a number',
    ]);
    expect(result.created).toBe(1);
    const { drop } = await api<{ drop: CableDrop }>(`/api/drops/${result.nodes[0]?.id ?? ''}`);
    expect(drop).toMatchObject({
      label: 'D-01',
      roomId: office.id,
      cableId: 'CBL-9',
      cableType: 'cat6a',
      terminationType: 'rj45_keystone',
      lengthValue: 25,
      lengthUnit: 'm',
      fromLocationText: 'Ceiling',
      fromNode: { type: 'rack', id: site.rack, port: null },
      toNode: { type: 'item', id: site.item, port: null },
      color: 'blue',
      status: 'spare',
    });
  });

  it('links two devices by name and port, and skips what the link rules refuse or a name two devices share', async () => {
    // The site's switch has no port count yet; a link lands on a numbered port.
    await api(`/api/items/${site.item}`, { method: 'PATCH', json: { details: { portCount: 8 } } });
    // AP 2 shares the switch's room, so the link needs no run to carry it.
    const ap = await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP 2', {});
    await addItem(api, `/api/rooms/${office.id}`, 'access_point', 'AP 1', {});
    await addItem(api, `/api/rooms/${site.room}`, 'access_point', 'AP 1', {});
    const result = await importInto('links', [
      { a: 'Core switch', aPort: '1', b: 'AP 2', medium: 'Ethernet cable', cableType: 'cat6' },
      { a: 'Core switch', aPort: '1', b: 'AP 2' },
      { a: 'Core switch', aPort: '2', b: 'AP 1' },
      { a: 'Core switch', aPort: '2', b: 'Nobody' },
      { a: 'Core switch', aPort: 'one', b: 'AP 2' },
      { a: 'Core switch', aPort: '3', b: 'AP 2', drop: 'D-99' },
    ]);
    const reasons = result.skipped.map((skip) => skip.reason);
    expect(reasons.slice(1)).toEqual([
      '2 devices are called "AP 1"; make the name unique first',
      'No device called "Nobody" in this property',
      'Port A "one" is not a number',
      'No cable run called "D-99" in this property',
    ]);
    // The second row repeated the first link, which the shared link rules refuse.
    expect(reasons[0]).toBe('Port 1 on Core switch is already in use');
    expect(result.created).toBe(1);
    expect(result.nodes[0]?.name).toBe('Core switch → AP 2');
    const { connections } = await api<{
      connections: { a: { itemId: string; port: number | null }; b: { itemId: string } }[];
    }>(`/api/clients/${site.client}/connections`);
    expect(connections.some((link) => link.a.itemId === site.item && link.b.itemId === ap.id)).toBe(
      true,
    );
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'import_completed: 1 link from a spreadsheet; 5 rows skipped',
    );
  });

  it('refuses a row that is not text cells, an empty file, an unknown property, and no session', async () => {
    const result = await importInto('rooms', [42, { name: 'Loft' }]);
    expect(result.skipped).toEqual([{ index: 0, reason: 'Not a row of text cells' }]);
    expect(result.created).toBe(1);
    await importInto('rooms', [], HTTP_STATUS.BAD_REQUEST);
    await api(
      `/api/properties/${crypto.randomUUID()}/import`,
      { method: 'POST', json: { kind: 'rooms', rows: [{ name: 'X' }] } },
      HTTP_STATUS.NOT_FOUND,
    );
    const anonymous = await call(`/api/properties/${site.property}/import`, {
      method: 'POST',
      json: { kind: 'rooms', rows: [{ name: 'X' }] },
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});

describe('tester results into a property', () => {
  let tester: Site;
  let runs: Record<string, string>;

  async function testerImport(
    rows: readonly unknown[],
    options: { preview?: boolean; dateOrder?: string } = {},
    expected: number = HTTP_STATUS.OK,
  ): Promise<PropertyImportResult> {
    const path = `/api/properties/${tester.property}/import${options.preview === true ? '/preview' : ''}`;
    return await api<PropertyImportResult>(
      path,
      {
        method: 'POST',
        json: {
          kind: 'readings',
          rows,
          ...(options.dateOrder === undefined ? {} : { dateOrder: options.dateOrder }),
        },
      },
      expected,
    );
  }

  async function readingsOf(cableId: string): Promise<CableReading[]> {
    const { readings } = await api<{ readings: CableReading[] }>(
      `/api/drops/${runs[cableId] ?? ''}/readings`,
    );
    return readings;
  }

  /** A LinkWare row as the browser sends it once mapped (src/import/fixtures/tester.ts). */
  function linkware(
    cableId: string,
    when: string,
    result: string,
    extra: Record<string, string> = {},
  ): Record<string, string> {
    return {
      cableId,
      testedAt: when,
      result,
      lengthValue: '52.3',
      lengthUnit: 'ft',
      nextDb: '5.4',
      attenuationDb: '8.1',
      returnLossDb: '14.2',
      limit: 'TIA Cat 6 Perm. Link',
      wiremap: 'PASS',
      testerModel: 'DSX-8000',
      testerSerial: '1234567',
      operator: 'Avery',
      ...extra,
    };
  }

  beforeAll(async () => {
    tester = await createSite(api, {
      client: 'Certify Co',
      property: 'Annex',
      room: 'Comms',
      rack: 'Rack T',
      item: 'Edge switch',
    });
    const made = await api<PropertyImportResult>(`/api/properties/${tester.property}/import`, {
      method: 'POST',
      json: {
        kind: 'drops',
        rows: [
          { label: 'Desk 1', room: 'Comms', cableId: 'CBL-0001' },
          { label: 'Desk 2', room: 'Comms', cableId: 'CBL-0002' },
          { label: 'Desk 3', room: 'Comms', cableId: 'D-101' },
          { label: 'Desk 4', room: 'Comms', cableId: 'd101' },
        ],
      },
    });
    if (made.created !== made.nodes.length || made.nodes.length !== 4) {
      throw new Error(`The runs were not all made: ${JSON.stringify(made.skipped)}`);
    }
    const ids: Record<string, string> = {};
    for (const node of made.nodes) {
      const { drop } = await api<{ drop: CableDrop }>(`/api/drops/${node.id}`);
      ids[drop.cableId] = drop.id;
    }
    runs = ids;
  });

  it('previews which rows match a run, and why the others do not, writing nothing', async () => {
    const result = await testerImport(
      [
        linkware('CBL-0001', '10/01/2026 02:03:15 PM', 'PASS'),
        linkware('cbl 2', '10/01/2026 02:05:40 PM', 'FAIL', { lengthValue: '16.1 m' }),
        linkware('CBL-0099', '10/01/2026 02:09:51 PM', 'PASS'),
        linkware('D 101', '10/01/2026 02:11:00 PM', 'PASS'),
        linkware('CBL-0001', '10/01/2026 02:12:00 PM', 'MAYBE'),
        linkware('CBL-0002', '02/30/2026', 'PASS'),
        { cableId: 'CBL-0001' },
      ],
      { preview: true, dateOrder: 'mdy' },
    );
    expect(result.preview).toBe(true);
    expect(result.created).toBe(0);
    expect(result.matched).toEqual([
      {
        index: 0,
        id: runs['CBL-0001'],
        name: 'CBL-0001 · Desk 1',
        detail: 'Pass · 2026-10-01 14:03:15 · wiremap pass · NEXT 5.4 dB · loss 8.1 dB',
      },
      {
        index: 1,
        id: runs['CBL-0002'],
        name: 'CBL-0002 · Desk 2',
        detail: 'Fail · 2026-10-01 14:05:40 · wiremap pass · NEXT 5.4 dB · loss 8.1 dB',
      },
    ]);
    expect(result.skipped).toEqual([
      { index: 2, reason: 'No run with cable ID "CBL-0099" in this property' },
      {
        index: 3,
        reason: '2 runs have a cable ID like "D 101" (D-101, d101); use the exact one',
      },
      { index: 4, reason: 'Unknown result "MAYBE"' },
      { index: 5, reason: 'Date "02/30/2026" is not a day of the calendar' },
      { index: 6, reason: 'No result; every reading needs PASS or FAIL' },
    ]);
    expect(await readingsOf('CBL-0001')).toEqual([]);
    expect(await nodeHistory(api, 'properties', tester.property)).not.toContainEqual(
      expect.stringMatching(/^readings_imported/u),
    );
  });

  it('records the matched rows as readings that roll the run up, with history, and skips them the second time', async () => {
    const rows = [
      // Day first, as a PC set to a European locale writes it.
      linkware('CBL-0001', '01/10/2026 02:03:15 PM', 'FAIL'),
      linkware('CBL-0001', '01/10/2026 04:30:00 PM', 'PASS*'),
      linkware('cbl 2', '01/02/2026', 'PASS', { lengthValue: '16.1 m', returnLossDb: '' }),
      linkware('cbl 2', '01/02/2026', 'PASS', { lengthValue: '16.1 m', returnLossDb: '' }),
    ];
    const result = await testerImport(rows, { dateOrder: 'dmy' });
    expect(result.preview).toBe(false);
    expect(result.created).toBe(3);
    expect(result.skipped).toEqual([
      { index: 3, duplicate: true, reason: 'Repeats row 3: the same test of CBL-0002' },
    ]);
    const first = await readingsOf('CBL-0001');
    expect(first.map((reading) => [reading.testedAt, reading.result])).toEqual([
      ['2026-10-01T16:30:00', 'marginal'],
      ['2026-10-01T14:03:15', 'fail'],
    ]);
    expect(first[0]).toMatchObject({
      testedOn: '2026-10-01',
      wiremap: 'pass',
      lengthValue: 52.3,
      lengthUnit: 'ft',
      nextDb: 5.4,
      attenuationDb: 8.1,
      tester: 'DSX-8000 S/N 1234567',
      notes: 'Limit TIA Cat 6 Perm. Link · Return loss 14.2 dB · Operator Avery',
    });
    expect(await readingsOf('CBL-0002')).toEqual([
      expect.objectContaining({
        testedOn: '2026-02-01',
        testedAt: null,
        lengthValue: 16.1,
        lengthUnit: 'm',
        notes: 'Limit TIA Cat 6 Perm. Link · Operator Avery',
      }),
    ]);
    // The latest test by the tester's clock is the run's verdict, as a typed reading's would be.
    const { drop } = await api<{ drop: CableDrop }>(`/api/drops/${runs['CBL-0001'] ?? ''}`);
    expect(drop).toMatchObject({
      testResult: 'marginal',
      testedOn: '2026-10-01',
      measuredLength: 52.3,
    });
    expect(await nodeHistory(api, 'drops', runs['CBL-0001'] ?? '')).toContain(
      'readings_imported: 2 tester readings imported; the latest is Marginal on 2026-10-01 16:30:00',
    );
    expect(await nodeHistory(api, 'drops', runs['CBL-0002'] ?? '')).toContain(
      'readings_imported: 1 tester reading imported: Pass on 2026-02-01',
    );
    expect(await nodeHistory(api, 'properties', tester.property)).toContain(
      "readings_imported: 3 tester readings on 2 runs from a tester's file; 1 row skipped",
    );
    // The same file again records nothing: every test is already there.
    const again = await testerImport(rows, { dateOrder: 'dmy' });
    expect(again.created).toBe(0);
    expect(again.skipped.map((skip) => [skip.index, skip.duplicate, skip.reason])).toEqual([
      [0, true, 'Already recorded: CBL-0001 has a reading from 2026-10-01 14:03:15'],
      [1, true, 'Already recorded: CBL-0001 has a reading from 2026-10-01 16:30:00'],
      [2, true, 'Already recorded: CBL-0002 has a reading from 2026-02-01'],
      [3, true, 'Already recorded: CBL-0002 has a reading from 2026-02-01'],
    ]);
    expect(await readingsOf('CBL-0001')).toHaveLength(2);
  });

  it('reads dates in the order the file settles when the request names none, and refuses to guess', async () => {
    const settled = await testerImport(
      [
        linkware('CBL-0001', '10/13/2026 09:00', 'PASS'),
        linkware('CBL-0002', '10/01/2026 09:05', 'PASS'),
      ],
      { preview: true },
    );
    expect(settled.matched.map((row) => row.detail.split(' · ', 2)[1])).toEqual([
      '2026-10-13 09:00',
      '2026-10-01 09:05',
    ]);
    const unsettled = await testerImport([linkware('CBL-0001', '10/01/2026 09:00', 'PASS')], {
      preview: true,
    });
    expect(unsettled.matched).toEqual([]);
    expect(unsettled.skipped).toEqual([
      {
        index: 0,
        reason:
          'Date "10/01/2026" could be day or month first; choose the order the file writes dates in',
      },
    ]);
  });

  it('previews tester results only, and refuses an unknown property and a session-less caller', async () => {
    await api(
      `/api/properties/${tester.property}/import/preview`,
      { method: 'POST', json: { kind: 'rooms', rows: [{ name: 'X' }] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const row = { cableId: 'CBL-0001', result: 'PASS' };
    await api(
      `/api/properties/${crypto.randomUUID()}/import/preview`,
      { method: 'POST', json: { kind: 'readings', rows: [row] } },
      HTTP_STATUS.NOT_FOUND,
    );
    const anonymous = await call(`/api/properties/${tester.property}/import/preview`, {
      method: 'POST',
      json: { kind: 'readings', rows: [row] },
    });
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('records tester calibration dates, rejects unparseable ones, and reconciles untested runs', async () => {
    const preview = await testerImport(
      [
        {
          ...linkware('D-101', '2026-11-05 10:00', 'PASS'),
          calibratedOn: '2026-05-20',
        },
        {
          ...linkware('d101', '2026-11-05 10:05', 'PASS'),
          calibratedOn: 'not-a-date',
        },
      ],
      { preview: true, dateOrder: 'mdy' },
    );
    expect(preview.matched).toHaveLength(1);
    expect(preview.matched[0]?.detail).toContain('cal. 2026-05-20');
    expect(preview.skipped).toEqual([
      expect.objectContaining({
        index: 1,
        reason: expect.stringMatching(/^Calibration date:/u),
      }),
    ]);
    expect(preview.reconciliation).toMatchObject({
      totalRuns: Object.keys(runs).length,
      matchedInFile: 1,
      withoutCableId: 0,
    });
    expect(preview.reconciliation?.stillUntested.map((entry) => entry.cableId)).toEqual(['d101']);

    const saved = await testerImport(
      [
        {
          ...linkware('D-101', '2026-11-05 10:00', 'PASS'),
          calibratedOn: '2026-05-20',
        },
      ],
      { dateOrder: 'mdy' },
    );
    expect(saved.created).toBe(1);
    const stored = await readingsOf('D-101');
    expect(stored[0]?.calibratedOn).toBe('2026-05-20');

    // Direct manual reading route also persists calibratedOn.
    const manual = await api<{ readings: CableReading[] }>(
      `/api/drops/${runs['d101'] ?? ''}/readings`,
      {
        method: 'POST',
        json: {
          result: 'pass',
          testedOn: '2026-11-06',
          tester: 'DSX-8000',
          calibratedOn: '2026-04-01',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(manual.readings[0]?.calibratedOn).toBe('2026-04-01');
  });
});
