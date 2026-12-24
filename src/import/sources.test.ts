// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { IMPORT_SOURCES } from '../../shared/schemas/import.ts';
import { FING_CSV, FING_JSON } from './fixtures/fing.ts';
import { GENERIC_CSV } from './fixtures/generic.ts';
import { HUDU_CSV, HUDU_JSON } from './fixtures/hudu.ts';
import { ITGLUE_CSV, ITGLUE_JSON } from './fixtures/itglue.ts';
import { MERAKI_CSV } from './fixtures/meraki.ts';
import { UNIFI_ARRAY_JSON, UNIFI_NETWORK_JSON, UNIFI_SITE_MANAGER_JSON } from './fixtures/unifi.ts';
import { WIFI_EXPLORER_CSV } from './fixtures/wifi-explorer.ts';
import { mapRows, presetMapping, toImportRow } from './mapping.ts';
import {
  type FileKind,
  fileKind,
  IMPORT_SOURCE_LIST,
  importSource,
  type ImportSource,
  parseFile,
  tableFromRecords,
} from './sources.ts';
import type { ImportRow } from '../../shared/schemas/import.ts';

/** The whole client-side path for a file: parse, preset, map, finish with the guessed type. */
function importRows(source: ImportSource, kind: FileKind, text: string): ImportRow[] {
  const table = parseFile(source, kind, text);
  const mapping = presetMapping(source, table.headers);
  return mapRows(source, table.headers, mapping, table.rows).map((row) =>
    toImportRow(row, row.guessedType),
  );
}

describe('the registry', () => {
  it('has one source per id the schema knows, each accepting at least one kind', () => {
    expect(IMPORT_SOURCE_LIST.map((source) => source.id)).toEqual([...IMPORT_SOURCES]);
    for (const id of IMPORT_SOURCES) {
      expect(importSource(id).accepts.length).toBeGreaterThan(0);
    }
  });
});

describe('fileKind', () => {
  it('goes by the extension, else by the first character', () => {
    expect(fileKind('scan.CSV', '{')).toBe('csv');
    expect(fileKind('scan.json', 'a,b')).toBe('json');
    expect(fileKind('scan.tsv', '')).toBe('csv');
    expect(fileKind('scan.txt', '')).toBe('csv');
    expect(fileKind('', '  [{"a":1}]')).toBe('json');
    expect(fileKind('', '{"data":[]}')).toBe('json');
    expect(fileKind('pasted', 'IP,MAC')).toBe('csv');
  });
});

describe('Fing', () => {
  it('reads the CSV export: addresses, vendor, type words, and a hostname when the name is blank', () => {
    const rows = importRows(importSource('fing'), 'csv', FING_CSV);
    expect(rows).toHaveLength(8);
    expect(rows.map((row) => row.type)).toEqual([
      'router',
      'switch',
      'access_point',
      'camera',
      'printer',
      'server_nas',
      'computer',
      'other',
    ]);
    expect(rows[1]).toMatchObject({
      name: 'Core, 24 ports',
      make: 'Ubiquiti Networks',
      model: 'USW-24-PoE',
      ipAddress: '10.0.0.2',
      macAddress: 'aa:bb:cc:00:00:02',
    });
    expect(rows[2]?.name).toBe('ap-lobby');
    expect(rows[3]?.name).toBe('Door "front"');
    expect(rows[7]).toMatchObject({ name: 'Mystery box', ipAddress: '', macAddress: '' });
  });

  it('reads the JSON export through the assumed field names', () => {
    const rows = importRows(importSource('fing'), 'json', FING_JSON);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      type: 'router',
      name: 'Gateway',
      make: 'Ubiquiti Networks',
      model: 'UDM-Pro',
      ipAddress: '10.0.0.1',
      macAddress: 'aa:bb:cc:00:00:01',
    });
    expect(rows[1]).toMatchObject({ type: 'access_point', name: 'ap-lobby', model: 'U6-LR' });
  });
});

describe('Meraki', () => {
  it('reads the inventory: serial, MAC, model, name; the network and order number as extras', () => {
    const source = importSource('meraki');
    const table = parseFile(source, 'csv', MERAKI_CSV);
    expect(presetMapping(source, table.headers)).toEqual([
      'serial',
      'macAddress',
      'model',
      'name',
      'extra',
      'extra',
      'ignore',
      'ignore',
    ]);
    const rows = importRows(source, 'csv', MERAKI_CSV);
    expect(rows.map((row) => row.type)).toEqual([
      'firewall',
      'switch',
      'access_point',
      'camera',
      'other',
    ]);
    expect(rows[0]).toMatchObject({
      name: 'Edge firewall',
      make: 'Cisco Meraki',
      model: 'MX68',
      serial: 'Q2AB-1111-AAAA',
      macAddress: '00:18:0a:00:00:01',
      extras: [
        { key: 'Network', value: 'Clinic' },
        { key: 'Order number', value: '4C123456' },
      ],
    });
    expect(rows[2]?.name).toBe('');
    expect(rows[4]?.extras).toEqual([{ key: 'Order number', value: '4C123457' }]);
  });

  it('does not take JSON', () => {
    expect(() => parseFile(importSource('meraki'), 'json', '[]')).toThrow(/does not come as JSON/u);
  });
});

describe('UniFi', () => {
  it('reads the Network application list: type from the product family, firmware from version', () => {
    const rows = importRows(importSource('unifi'), 'json', UNIFI_NETWORK_JSON);
    expect(rows.map((row) => row.type)).toEqual(['router', 'switch', 'access_point', 'router']);
    expect(rows[0]).toMatchObject({
      name: 'Gateway',
      model: 'UDMPRO',
      ipAddress: '10.0.0.1',
      macAddress: 'aa:bb:cc:11:00:01',
      firmware: '4.1.13',
      serial: 'UDM0001',
      extras: [],
    });
    expect(rows[2]?.name).toBe('');
  });

  it('flattens the Site Manager hosts to their devices and reads the words', () => {
    const rows = importRows(importSource('unifi'), 'json', UNIFI_SITE_MANAGER_JSON);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      type: 'access_point',
      name: 'Hall AP',
      model: 'UAP-AC-Pro',
      macAddress: 'aa:bb:cc:11:00:05',
      firmware: '6.6.77',
    });
    expect(rows[1]).toMatchObject({ type: 'camera', name: 'Front door', model: 'G4 Doorbell' });
  });

  it('takes a bare array too, and keeps only the known keys as columns', () => {
    const source = importSource('unifi');
    const table = parseFile(source, 'json', UNIFI_ARRAY_JSON);
    expect(table.headers).toEqual(['mac', 'model', 'name', 'ip', 'type']);
    expect(importRows(source, 'json', UNIFI_ARRAY_JSON)[0]).toMatchObject({
      type: 'switch',
      name: 'Desk switch',
    });
    const network = parseFile(source, 'json', UNIFI_NETWORK_JSON);
    expect(network.headers).not.toContain('uplink');
    expect(network.headers).not.toContain('port_table');
  });

  it('refuses JSON that holds no devices, and text that is not JSON', () => {
    const source = importSource('unifi');
    expect(() => parseFile(source, 'json', '{"meta":{"rc":"ok"}}')).toThrow(/No devices found/u);
    expect(() => parseFile(source, 'json', '{"data":[]}')).toThrow(/No devices found/u);
    expect(() => parseFile(source, 'json', 'not json')).toThrow('The file is not valid JSON');
  });
});

describe('IT Glue', () => {
  it('reads the configurations CSV: primary IP, type words, hostname when the name is blank, the rest as extras', () => {
    const source = importSource('itglue');
    const table = parseFile(source, 'csv', ITGLUE_CSV);
    expect(presetMapping(source, table.headers)).toEqual([
      'extra',
      'name',
      'name',
      'ipAddress',
      'macAddress',
      'serial',
      'extra',
      'make',
      'model',
      'type',
      'extra',
      'firmware',
      'extra',
    ]);
    const rows = importRows(source, 'csv', ITGLUE_CSV);
    expect(rows.map((row) => row.type)).toEqual([
      'switch',
      'firewall',
      'access_point',
      'computer',
      'printer',
    ]);
    expect(rows[0]).toMatchObject({
      name: 'Core switch',
      make: 'Cisco',
      model: 'C9200L-24P',
      serial: 'FDO2001A',
      ipAddress: '10.1.0.2',
      macAddress: '00:11:22:33:44:01',
      extras: [
        { key: 'Organization', value: 'Acme Dental' },
        { key: 'Asset Tag', value: 'AT-100' },
        { key: 'Configuration Status', value: 'Active' },
        { key: 'Location', value: 'Server room' },
      ],
    });
    // No name: the hostname stands in, as the common preset has it.
    expect(rows[2]?.name).toBe('lobby-ap');
    expect(rows[1]?.firmware).toBe('FortiOS 7.4');
  });

  it('reads the API JSON through each configuration’s attributes', () => {
    const rows = importRows(importSource('itglue'), 'json', ITGLUE_JSON);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: 'Core switch',
      type: 'switch',
      make: 'Cisco',
      model: 'C9200L-24P',
      ipAddress: '10.1.0.2',
      serial: 'FDO2001A',
    });
    expect(rows[0]?.extras.map((extra) => extra.key)).toEqual([
      'organization-name',
      'asset-tag',
      'configuration-status-name',
      'location-name',
    ]);
    expect(rows[1]?.type).toBe('firewall');
  });
});

describe('Hudu', () => {
  it('reads an asset export: the primary facts, the asset type as words, the company as an extra', () => {
    const source = importSource('hudu');
    const table = parseFile(source, 'csv', HUDU_CSV);
    expect(presetMapping(source, table.headers)).toEqual([
      'name',
      'type',
      'extra',
      'serial',
      'macAddress',
      'ipAddress',
      'make',
      'model',
      'name',
      'firmware',
      'extra',
    ]);
    const rows = importRows(source, 'csv', HUDU_CSV);
    // "Network Device" settles nothing; the model's own word does.
    expect(rows.map((row) => row.type)).toEqual(['switch', 'firewall', 'access_point', 'computer']);
    expect(rows[0]).toMatchObject({
      name: 'Core switch',
      make: 'Cisco',
      model: 'C9200L-24P Switch',
      serial: 'FDO2001A',
      ipAddress: '10.1.0.2',
      macAddress: '00:11:22:33:44:01',
      extras: [
        { key: 'Company', value: 'Acme Dental' },
        { key: 'Archived', value: 'false' },
      ],
    });
  });

  it('reads the API JSON, lifting the layout’s fields into columns', () => {
    const rows = importRows(importSource('hudu'), 'json', HUDU_JSON);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: 'Core switch',
      type: 'switch',
      make: 'Cisco',
      serial: 'FDO2001A',
      ipAddress: '10.1.0.2',
      macAddress: '00:11:22:33:44:01',
    });
    expect(rows[1]?.firmware).toBe('FortiOS 7.4');
    // A layout field the preset does not know is offered as a column, not dropped.
    const table = parseFile(importSource('hudu'), 'json', HUDU_JSON);
    expect(table.headers).toContain('Notes');
    expect(table.headers).not.toContain('fields');
  });
});

describe('WiFi Explorer', () => {
  it('makes an access point of every BSSID, with the SSID beside its details', () => {
    const rows = importRows(importSource('wifi-explorer'), 'csv', WIFI_EXPLORER_CSV);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.type === 'access_point')).toBe(true);
    expect(rows[0]).toEqual({
      type: 'access_point',
      name: '',
      make: 'Ubiquiti Networks',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: 'aa:bb:cc:22:00:01',
      firmware: '',
      ssid: 'Clinic',
      details: { radios: [{ band: '', channel: '36', width: '', txPower: '' }] },
      extras: [
        { key: 'Mode', value: '802.11ax' },
        { key: 'Band', value: '5 GHz' },
        { key: 'Security', value: 'WPA2 Personal' },
      ],
    });
    expect(rows[3]).toMatchObject({
      make: 'Cisco Meraki',
      details: { radios: [{ band: '', channel: '11', width: '', txPower: '' }] },
    });
  });
});

describe('a spreadsheet', () => {
  it('reads a semicolon-delimited file by the common names, with the type from the words', () => {
    const rows = importRows(importSource('generic'), 'csv', GENERIC_CSV);
    expect(rows.map((row) => row.type)).toEqual(['phone', 'printer', 'ups']);
    expect(rows[0]).toMatchObject({
      name: 'Reception phone',
      make: 'Yealink',
      serial: 'YL0001',
      ipAddress: '10.0.0.70',
      macAddress: 'aa:bb:cc:33:00:01',
    });
    expect(rows[2]).toMatchObject({ name: 'Old UPS', make: 'APC', ipAddress: '', serial: '' });
  });

  it('reads JSON as a bare array or under a well-known key, every primitive key a column', () => {
    const source = importSource('generic');
    const bare = parseFile(source, 'json', '[{"name":"a","ip":"10.0.0.1","nested":{"x":1}}]');
    expect(bare).toEqual({ headers: ['name', 'ip'], rows: [['a', '10.0.0.1']] });
    const keyed = parseFile(source, 'json', '{"count":1,"results":[{"name":"b","ports":24}]}');
    expect(keyed).toEqual({ headers: ['name', 'ports'], rows: [['b', '24']] });
    const unknownKey = parseFile(source, 'json', '{"whatever":[{"name":"c","up":true}]}');
    expect(unknownKey.rows).toEqual([['c', 'true']]);
    expect(() => parseFile(source, 'json', '{"a":1}')).toThrow(/No devices found/u);
  });
});

describe('tableFromRecords', () => {
  it('orders columns as first seen and leaves a missing key empty', () => {
    expect(tableFromRecords([{ a: 1 }, { b: 'x', a: null }, { c: false }])).toEqual({
      headers: ['a', 'b', 'c'],
      rows: [
        ['1', '', ''],
        ['', 'x', ''],
        ['', '', 'false'],
      ],
    });
    expect(tableFromRecords([{ a: 1, b: 2 }], ['b'])).toEqual({ headers: ['b'], rows: [['2']] });
  });
});
