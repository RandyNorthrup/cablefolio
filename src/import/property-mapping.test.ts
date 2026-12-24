// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { csvTable } from './csv.ts';
import { LINK_LIVE_CSV, LINKWARE_CSV } from './fixtures/tester.ts';
import {
  headerDefaults,
  localeDateOrder,
  mappedCells,
  missingRequired,
  presetPropertyMapping,
  propertyImportRows,
} from './property-mapping.ts';

// The property import's mapping: headers that name a field by its key or its
// label map themselves, rows read one value per field, blank lines are dropped,
// and the required fields a mapping leaves out are named.

describe('presetPropertyMapping', () => {
  it('maps a header to the field whose key or label it names, and the rest to ignore', () => {
    expect(
      presetPropertyMapping('racks', ['Rack name', 'room', 'Height (U)', 'Notes', 'mountType']),
    ).toEqual(['name', 'room', 'units', 'ignore', 'mountType']);
    expect(presetPropertyMapping('links', ['Device A', 'Port A', 'Device B', 'Port B'])).toEqual([
      'a',
      'aPort',
      'b',
      'bPort',
    ]);
  });
});

describe('propertyImportRows', () => {
  it('reads one value per field from the first non-empty mapped cell and drops empty rows', () => {
    const rows = propertyImportRows(
      ['name', 'ignore', 'floor', 'floor'],
      [
        ['Closet', 'x', '', '2'],
        ['', '', '', ''],
        ['Office', 'y', '1', '3'],
      ],
    );
    expect(rows).toEqual([
      { name: 'Closet', floor: '2' },
      { name: 'Office', floor: '1' },
    ]);
  });
});

describe('missingRequired', () => {
  it('names the required fields the mapping leaves unfed', () => {
    expect(missingRequired('racks', ['name', 'ignore'])).toEqual(['Room']);
    expect(missingRequired('rooms', ['name'])).toEqual([]);
    expect(missingRequired('links', ['ignore'])).toEqual(['Device A', 'Device B']);
  });
});

describe('tester result files', () => {
  it('maps a LinkWare export by the headers it writes, and leaves what it cannot use', () => {
    const table = csvTable(LINKWARE_CSV);
    const mapping = presetPropertyMapping('readings', table.headers);
    expect(mapping).toEqual([
      'cableId',
      'testedAt',
      'result',
      'limit',
      'lengthValue',
      'nextDb',
      'attenuationDb',
      'returnLossDb',
      'wiremap',
      'testerSerial',
      'testerModel',
      'operator',
    ]);
    expect(missingRequired('readings', mapping)).toEqual([]);
    // The header's unit rides along on every row; the rows stay words.
    const defaults = headerDefaults('readings', table.headers, mapping);
    expect(defaults).toEqual({ lengthUnit: 'ft' });
    const [first] = propertyImportRows(mapping, table.rows, defaults);
    expect(first).toEqual({
      lengthUnit: 'ft',
      cableId: 'CBL-0001',
      testedAt: '10/01/2026 02:03:15 PM',
      result: 'PASS',
      limit: 'TIA Cat 6 Perm. Link',
      lengthValue: '52.3',
      nextDb: '5.4',
      attenuationDb: '8.1',
      returnLossDb: '14.2',
      wiremap: 'PASS',
      testerSerial: '1234567',
      testerModel: 'DSX-8000',
      operator: 'Avery',
    });
  });

  it('maps a Link-Live export with the date and time apart, its meters, and an unused column', () => {
    const table = csvTable(LINK_LIVE_CSV);
    const mapping = presetPropertyMapping('readings', table.headers);
    expect(mapping).toEqual([
      'testedAt',
      'time',
      'testerModel',
      'testerSerial',
      'ignore',
      'cableId',
      'result',
      'lengthValue',
      'wiremap',
      'notes',
    ]);
    expect(headerDefaults('readings', table.headers, mapping)).toEqual({ lengthUnit: 'm' });
    expect(mappedCells('testedAt', mapping, table.rows)).toEqual(['02/10/2026', '13/10/2026']);
  });

  it('adds no unit when a column names it, when the header says none, or for another kind', () => {
    expect(
      headerDefaults('readings', ['Length (m)', 'Units'], ['lengthValue', 'lengthUnit']),
    ).toEqual({});
    expect(headerDefaults('readings', ['Length'], ['lengthValue'])).toEqual({});
    expect(headerDefaults('readings', ['Length (m)'], ['ignore'])).toEqual({});
    expect(headerDefaults('drops', ['Length (m)'], ['lengthValue'])).toEqual({});
    // A row with nothing in it stays out even when there is a default to add.
    expect(propertyImportRows(['cableId'], [[''], ['CBL-1']], { lengthUnit: 'm' })).toEqual([
      { lengthUnit: 'm', cableId: 'CBL-1' },
    ]);
  });
});

describe('localeDateOrder', () => {
  it('offers month first where the locale writes it so, and day first elsewhere', () => {
    expect(localeDateOrder('en-US')).toBe('mdy');
    expect(localeDateOrder('en-GB')).toBe('dmy');
    expect(localeDateOrder('de-DE')).toBe('dmy');
  });
});
