// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { csvTable, detectDelimiter, parseCsv } from './csv.ts';
import { FING_CSV } from './fixtures/fing.ts';
import { GENERIC_CSV } from './fixtures/generic.ts';

const BOM = String.fromCodePoint(0xfe_ff);

describe('parseCsv', () => {
  it('splits plain rows on commas and LF', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('accepts CRLF and lone CR row ends alike', () => {
    expect(parseCsv('a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
    expect(parseCsv('a,b\r1,2\r')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps commas, doubled quotes, and line breaks inside quoted cells', () => {
    expect(parseCsv('name,note\n"Core, 24 ports","He said ""hi""\nthen left"')).toEqual([
      ['name', 'note'],
      ['Core, 24 ports', 'He said "hi"\nthen left'],
    ]);
  });

  it('leaves a quote inside an unquoted cell alone', () => {
    expect(parseCsv('a,b\n12" rack,x')).toEqual([
      ['a', 'b'],
      ['12" rack', 'x'],
    ]);
  });

  it('drops a leading byte-order mark', () => {
    expect(parseCsv(`${BOM}a,b\n1,2`)[0]).toEqual(['a', 'b']);
  });

  it('keeps empty cells, including at the ends of a row', () => {
    expect(parseCsv('a,b,c\n,2,\n"",,3')).toEqual([
      ['a', 'b', 'c'],
      ['', '2', ''],
      ['', '', '3'],
    ]);
  });

  it('keeps ragged rows as they are and drops blank lines', () => {
    expect(parseCsv('a,b,c\n1\n\n1,2,3,4\n,,\n')).toEqual([
      ['a', 'b', 'c'],
      ['1'],
      ['1', '2', '3', '4'],
    ]);
  });

  it('reads an empty text as no rows', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });

  it('reads the Fing fixture with its BOM, CRLFs, and quoted cells', () => {
    const rows = parseCsv(FING_CSV);
    expect(rows).toHaveLength(9);
    expect(rows[0]).toEqual([
      'IP Address',
      'MAC Address',
      'Vendor',
      'Device Type',
      'Name',
      'Model',
      'Hostname',
    ]);
    expect(rows[2]?.[4]).toBe('Core, 24 ports');
    expect(rows[4]?.[4]).toBe('Door "front"');
  });
});

describe('detectDelimiter', () => {
  it('picks the delimiter that splits the header into the most cells, outside quotes', () => {
    expect(detectDelimiter('a,b,c\n1;2;3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1,2')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"a;b;c",d\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });

  it('is applied by parseCsv unless one is given', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a;b\n1;2', ',')).toEqual([['a;b'], ['1;2']]);
  });
});

describe('csvTable', () => {
  it('takes the first row as trimmed headers and the rest as rows', () => {
    expect(csvTable(' a , b\n1,2')).toEqual({ headers: ['a', 'b'], rows: [['1', '2']] });
  });

  it('reads the semicolon-delimited spreadsheet fixture with its short last row', () => {
    const table = csvTable(GENERIC_CSV);
    expect(table.headers).toEqual([
      'Device',
      'Where',
      'IP',
      'MAC',
      'Manufacturer',
      'Serial number',
      'Notes',
    ]);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[2]).toEqual(['Old UPS', 'Closet', '', '', 'APC']);
  });

  it('refuses an empty file', () => {
    expect(() => csvTable('')).toThrow('The file has no rows');
  });
});
