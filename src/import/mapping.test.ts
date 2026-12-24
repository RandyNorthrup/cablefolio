// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { SHORT_TEXT_MAX_LENGTH } from '../../shared/constants.ts';
import { csvTable } from './csv.ts';
import { FING_CSV } from './fixtures/fing.ts';
import { GENERIC_CSV } from './fixtures/generic.ts';
import {
  guessType,
  type ImportField,
  mapRows,
  presetMapping,
  type SourceRules,
  toImportRow,
} from './mapping.ts';
import { importSource } from './sources.ts';

const bare: SourceRules = { columns: {} };

describe('guessType', () => {
  it('reads the word table by whole words, most specific kind first', () => {
    expect(guessType(['Switch'])).toBe('switch');
    expect(guessType(['UniFi Switch'])).toBe('switch');
    expect(guessType(['IP Camera'])).toBe('camera');
    expect(guessType(['', 'AXIS M3065-V'])).toBe('camera');
    expect(guessType(['Hikvision DS-2CD'])).toBe('camera');
    expect(guessType(['Printer'])).toBe('printer');
    expect(guessType(['Phone'])).toBe('phone');
    expect(guessType(['NAS'])).toBe('server_nas');
    expect(guessType(['', '', 'Synology'])).toBe('server_nas');
    expect(guessType(['Router'])).toBe('router');
    expect(guessType(['Gateway'])).toBe('router');
    expect(guessType(['UPS'])).toBe('ups');
    expect(guessType(['Wi-Fi'])).toBe('access_point');
    expect(guessType(['', 'U6-LR'])).toBe('access_point');
    expect(guessType(['', '', 'unifi'])).toBe('access_point');
    expect(guessType(['Ubiquiti UAP'])).toBe('access_point');
  });

  it('tells a laptop, a screen, and a 3D printer from the desktop and the paper one', () => {
    expect(guessType(['Laptop'])).toBe('laptop');
    expect(guessType(['', 'MacBook Pro 14'])).toBe('laptop');
    expect(guessType(['Desktop'])).toBe('computer');
    expect(guessType(['Workstation'])).toBe('computer');
    expect(guessType(['Display'])).toBe('screen');
    expect(guessType(['', 'Samsung QM55B', 'Signage'])).toBe('screen');
    // "3D printer" carries the word "printer", so the more specific kind wins.
    expect(guessType(['3D Printer'])).toBe('printer_3d');
    expect(guessType(['', 'Prusa MK4'])).toBe('printer_3d');
    expect(guessType(['Printer'])).toBe('printer');
  });

  it('takes the first text that names a type, so the type column beats the vendor', () => {
    expect(guessType(['Router', 'USW-24', 'Ubiquiti'])).toBe('router');
    expect(guessType(['Generic', 'USW-24', 'Ubiquiti'])).toBe('switch');
  });

  it('does not find a word inside another, and falls back to other', () => {
    expect(guessType(['Groups'])).toBe('other');
    expect(guessType(['Apple', 'iPad'])).toBe('other');
    expect(guessType([])).toBe('other');
    expect(guessType(['', ''])).toBe('other');
  });
});

describe('presetMapping', () => {
  it('maps the Fing headers to fields and ignores the rest', () => {
    const { headers } = csvTable(FING_CSV);
    expect(presetMapping(importSource('fing'), headers)).toEqual([
      'ipAddress',
      'macAddress',
      'make',
      'type',
      'name',
      'model',
      'name',
    ]);
  });

  it('maps a generic spreadsheet by the common names and ignores unknown headings', () => {
    const { headers } = csvTable(GENERIC_CSV);
    expect(presetMapping(importSource('generic'), headers)).toEqual([
      'name',
      'ignore',
      'ipAddress',
      'macAddress',
      'make',
      'serial',
      'ignore',
    ]);
  });

  it('maps nothing for a source with no columns', () => {
    expect(presetMapping(bare, ['a', 'b'])).toEqual(['ignore', 'ignore']);
  });
});

describe('mapRows', () => {
  const headers = ['Name', 'IP', 'MAC', 'Kind', 'Hostname', 'Site', 'Notes'];
  const mapping: ImportField[] = [
    'name',
    'ipAddress',
    'macAddress',
    'type',
    'name',
    'extra',
    'extra',
  ];

  it('takes the first non-empty cell for a field, keeps extras by header, and guesses the type', () => {
    const [row] = mapRows(bare, headers, mapping, [
      ['', ' 10.0.0.5 ', 'AA-BB-CC-DD-EE-FF', 'Printer', 'brw-1', 'Clinic', ''],
    ]);
    expect(row?.values).toMatchObject({
      name: 'brw-1',
      ipAddress: '10.0.0.5',
      macAddress: 'aa:bb:cc:dd:ee:ff',
      type: 'Printer',
    });
    expect(row?.extras).toEqual([{ key: 'Site', value: 'Clinic' }]);
    expect(row?.guessedType).toBe('printer');
    expect(row?.warnings).toEqual([]);
  });

  it('reads a blank make from the MAC address’s own prefix and says it did', () => {
    const columns = ['Name', 'MAC', 'Make'];
    const fields: ImportField[] = ['name', 'macAddress', 'make'];
    const [guessed, given, unknown] = mapRows(bare, columns, fields, [
      ['AP 1', '00:15:6d:aa:bb:cc', ''],
      ['AP 2', '00:15:6d:aa:bb:cd', 'Refurb House'],
      ['Desk 4', '00:11:22:33:44:55', ''],
    ]);
    expect(guessed?.values.make).toBe('Ubiquiti');
    expect(guessed?.warnings).toEqual(['Make read from the MAC address: Ubiquiti']);
    // A make the file gives is never overwritten.
    expect(given?.values.make).toBe('Refurb House');
    expect(given?.warnings).toEqual([]);
    // An address the curated table does not carry leaves the field blank.
    expect(unknown?.values.make).toBe('');
    expect(unknown?.warnings).toEqual([]);
  });

  it('blanks an address that is not one and says so', () => {
    const [row] = mapRows(bare, headers, mapping, [
      ['Box', '10.0.0.999', 'not a mac', '', '', '', ''],
    ]);
    expect(row?.values.ipAddress).toBe('');
    expect(row?.values.macAddress).toBe('');
    expect(row?.warnings).toEqual([
      'MAC address "not a mac" is not one; left blank',
      'IP address "10.0.0.999" is not one; left blank',
    ]);
    expect(row?.guessedType).toBe('other');
  });

  it('treats a missing cell in a ragged row as empty', () => {
    const [row] = mapRows(bare, headers, mapping, [['Short row']]);
    expect(row?.values).toMatchObject({ name: 'Short row', ipAddress: '', macAddress: '' });
    expect(row?.extras).toEqual([]);
  });

  it('applies a fixed type, a fixed make, and a source vocabulary', () => {
    const fixed: SourceRules = { columns: {}, fixedType: 'camera', make: 'Acme' };
    expect(mapRows(fixed, ['Name', 'Make'], ['name', 'make'], [['Cam', '']])[0]).toMatchObject({
      guessedType: 'camera',
      values: { make: 'Acme' },
    });
    expect(
      mapRows(fixed, ['Name', 'Make'], ['name', 'make'], [['Cam', 'Axis']])[0]?.values.make,
    ).toBe('Axis');
    const vocab: SourceRules = {
      columns: {},
      typeOf: (values) => (values.type === 'x' ? 'ups' : null),
    };
    const rows = mapRows(vocab, ['Type'], ['type'], [['x'], ['Switch']]);
    expect(rows.map((row) => row.guessedType)).toEqual(['ups', 'switch']);
  });

  it('warns when the row would fail the shared schema', () => {
    const [row] = mapRows(bare, ['Name'], ['name'], [['x'.repeat(SHORT_TEXT_MAX_LENGTH + 1)]]);
    expect(row?.warnings[0]).toMatch(/^Will be skipped: name /u);
  });

  it('names an extra after its column when the header is blank', () => {
    const [row] = mapRows(bare, ['', 'Name'], ['extra', 'name'], [['v', 'n']]);
    expect(row?.extras).toEqual([{ key: 'Column 1', value: 'v' }]);
  });
});

describe('toImportRow', () => {
  const [mapped] = mapRows(
    bare,
    ['SSID', 'Channel', 'BSSID'],
    ['ssid', 'channel', 'macAddress'],
    [['Clinic', '36', 'aa:bb:cc:22:00:01']],
  );

  it('carries the SSID beside the details and the channel in them', () => {
    expect(toImportRow(mapped!, 'access_point')).toEqual({
      type: 'access_point',
      name: '',
      make: '',
      model: '',
      serial: '',
      ipAddress: '',
      macAddress: 'aa:bb:cc:22:00:01',
      firmware: '',
      // The SSID is a name; the Worker turns it into a WLAN of the client and
      // puts that row's id on the device.
      ssid: 'Clinic',
      details: { radios: [{ band: '', channel: '36', width: '', txPower: '' }] },
      extras: [],
    });
    const router = toImportRow(mapped!, 'router');
    expect(router.ssid).toBe('Clinic');
    expect(router.details).toEqual({
      radios: [{ band: '', channel: '36', width: '', txPower: '' }],
    });
  });

  it('drops them for a type without Wi-Fi fields, so the Worker accepts the row', () => {
    const wired = toImportRow(mapped!, 'switch');
    expect(wired.details).toEqual({});
    expect(wired.ssid).toBe('');
  });
});
