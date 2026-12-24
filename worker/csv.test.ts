// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { csvCell, csvDocument } from '../shared/csv.ts';

describe('csvCell', () => {
  it('leaves plain text, numbers, and blanks as they are', () => {
    expect(csvCell('Rack 1')).toBe('Rack 1');
    expect(csvCell(75)).toBe('75');
    expect(csvCell(0)).toBe('0');
    expect(csvCell(null)).toBe('');
    expect(csvCell('')).toBe('');
  });

  it('quotes a cell with a comma, a quote, or a line break, doubling its quotes', () => {
    expect(csvCell('Closet, east')).toBe('"Closet, east"');
    expect(csvCell('19" rack')).toBe('"19"" rack"');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('back\rhere')).toBe('"back\rhere"');
  });

  it('prefixes a cell a spreadsheet would run as a formula', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+5')).toBe("'+5");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tx')).toBe("'\tx");
    // A number is a number, not a formula; and a word with a sign inside is left alone.
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('D-01')).toBe('D-01');
    expect(csvCell('=HYPERLINK("x"),y')).toBe('"\'=HYPERLINK(""x""),y"');
  });
});

describe('csvDocument', () => {
  it('writes the header and every row with CRLF after each', () => {
    expect(
      csvDocument(
        ['label', 'length'],
        [
          ['D-01', 75],
          ['D-02', null],
        ],
      ),
    ).toBe('label,length\r\nD-01,75\r\nD-02,\r\n');
    expect(csvDocument(['a'], [])).toBe('a\r\n');
  });
});
