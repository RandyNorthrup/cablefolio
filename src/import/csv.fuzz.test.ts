// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { csvDocument } from '../../shared/csv.ts';
import { parseCsv } from './csv.ts';

// The CSV reader takes files from strangers, and the CSV writer makes files a
// spreadsheet opens. Two promises, whatever the text: what the app writes, the
// app reads back; and no cell it writes starts a formula.

/** Text with the characters that matter to a CSV far more often than chance. */
const cellText = fc.string({
  unit: fc.oneof(
    fc.constantFrom('"', ',', ';', '\t', '\r', '\n', '=', '+', '-', '@', "'"),
    fc.string({ minLength: 1, maxLength: 1 }),
  ),
  maxLength: 12,
});
/** A row with something in it: the reader drops the ones that are entirely empty. */
const table = fc
  .integer({ min: 1, max: 5 })
  .chain((width) =>
    fc.array(fc.array(cellText, { minLength: width, maxLength: width }), {
      minLength: 1,
      maxLength: 6,
    }),
  )
  .filter((rows) => rows.every((row) => row.some((cell) => cell !== '')));

const FORMULA_START = /^[=+\-@\t\r]/u;

describe('CSV, fuzzed', () => {
  it('reads back every table it writes, but for the guard before a formula', async () => {
    await fc.assert(
      fc.property(table, (rows) => {
        const [header = [], ...body] = rows;
        const guarded = rows.map((row) =>
          row.map((cell) => (FORMULA_START.test(cell) ? `'${cell}` : cell)),
        );
        expect(parseCsv(csvDocument(header, body), ',')).toEqual(guarded);
      }),
    );
  });

  it('never writes a cell that a spreadsheet would run', async () => {
    await fc.assert(
      fc.property(table, (rows) => {
        const [header = [], ...body] = rows;
        const written = parseCsv(csvDocument(header, body), ',').flat();
        expect(written.filter((cell) => FORMULA_START.test(cell))).toEqual([]);
      }),
    );
  });

  it('reads any text without failing', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (text) => {
        for (const row of parseCsv(text)) {
          expect(row.some((cell) => cell !== '')).toBe(true);
        }
      }),
    );
  });
});
