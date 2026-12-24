// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { columnsQuery, parseColumns, selectColumns } from './table-columns.ts';

// Column pick and order: the query value read leniently, the link written back,
// and the table cut to the chosen columns in the chosen order — or refused by
// name when a column does not exist.

const HEADER = ['name', 'type', 'serial'];
const ROWS = [
  ['Core switch', 'Switch', 'S1'],
  ['AP-1', 'Access point', ''],
];

describe('parseColumns', () => {
  it('reads a list, trims, drops blanks and repeats, and tells absent from empty', () => {
    expect(parseColumns()).toBeNull();
    expect(parseColumns(null)).toBeNull();
    expect(parseColumns('')).toEqual([]);
    expect(parseColumns(' serial , name,,serial ')).toEqual(['serial', 'name']);
  });
});

describe('columnsQuery', () => {
  it('writes the parameter, encoded, and nothing for every column', () => {
    expect(columnsQuery(null)).toBe('');
    expect(columnsQuery([])).toBe('');
    expect(columnsQuery(['short ID', 'name'])).toBe('columns=short%20ID%2Cname');
  });
});

describe('selectColumns', () => {
  it('keeps the chosen order', () => {
    const picked = selectColumns(HEADER, ROWS, ['serial', 'name']);
    expect(picked.header).toEqual(['serial', 'name']);
    expect(picked.rows).toEqual([
      ['S1', 'Core switch'],
      ['', 'AP-1'],
    ]);
  });

  it('leaves the whole table when nothing is chosen', () => {
    expect(selectColumns(HEADER, ROWS, null)).toEqual({ header: HEADER, rows: ROWS });
    expect(selectColumns(HEADER, ROWS, [])).toEqual({ header: HEADER, rows: ROWS });
  });

  it('refuses a column that does not exist, by name', () => {
    expect(() => selectColumns(HEADER, ROWS, ['name', 'nope'])).toThrow('No such column: nope');
  });
});
