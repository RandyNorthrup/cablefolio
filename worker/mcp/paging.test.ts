// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { MCP_PAGE_SIZE, MCP_PAGE_SIZE_MAX, MCP_RESULT_MAX_BYTES } from '../../shared/constants.ts';
import { base64UrlEncode } from '../crypto/base64url.ts';
import {
  encodeCursor,
  fitPage,
  fitRecord,
  isJsonObject,
  jsonBytes,
  pageRequest,
  ToolFailure,
} from './paging.ts';

// Paging and size limits of the MCP tools: the opaque cursor, a page that holds
// fewer rows when that many would not fit, and a record whose lists are cut
// short — and say so — rather than refused or clipped.

/** How many entries a list in a result holds. */
function lengthOf(value: unknown): number {
  if (!Array.isArray(value)) {
    throw new TypeError('not a list');
  }
  return value.length;
}

/** A page that is just its rows. */
function build(shown: readonly unknown[]) {
  return { rows: shown };
}

/** A row of about `bytes` bytes of JSON. */
function row(index: number, bytes: number): { index: number; text: string } {
  return { index, text: 'x'.repeat(bytes) };
}

describe('pageRequest', () => {
  it('starts at the first row, at the size asked or the default', () => {
    expect(pageRequest()).toEqual({ offset: 0, limit: MCP_PAGE_SIZE });
    expect(pageRequest(undefined, 7)).toEqual({ offset: 0, limit: 7 });
  });

  it('continues from a cursor it made, whatever size is asked then', () => {
    const cursor = encodeCursor({ offset: 40, limit: 20 });
    expect(pageRequest(cursor, 5)).toEqual({ offset: 40, limit: 20 });
  });

  it('refuses a cursor it did not make, as a failure the model can act on', () => {
    const encode = (value: unknown) =>
      base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
    const strangers = [
      'not base64!',
      base64UrlEncode(new TextEncoder().encode('not json')),
      base64UrlEncode(new Uint8Array([0xff, 0xfe])),
      encode({ o: -1, l: 5 }),
      encode({ o: 0, l: MCP_PAGE_SIZE_MAX + 1 }),
      encode({ offset: 0 }),
    ];
    for (const cursor of strangers) {
      expect(() => pageRequest(cursor)).toThrow(ToolFailure);
    }
    expect(() => pageRequest('not base64!')).toThrow(/start from the first page/u);
  });
});

describe('fitPage', () => {
  it('takes up to the limit and names the cursor that continues the list', () => {
    const rows = [0, 1, 2, 3, 4].map((index) => row(index, 10));
    const page = fitPage(rows, rows.length, { offset: 0, limit: 2 }, build);
    expect(page['rows']).toEqual(rows.slice(0, 2));
    expect(page['total']).toBe(5);
    expect(pageRequest(String(page['nextCursor']))).toEqual({ offset: 2, limit: 2 });
  });

  it('gives no cursor on the last page, nor past the end', () => {
    const rows = [row(0, 10), row(1, 10)];
    expect(fitPage(rows, 2, { offset: 0, limit: 5 }, build)['nextCursor']).toBeUndefined();
    const past = fitPage([], 2, { offset: 10, limit: 5 }, build);
    expect(past).toEqual({ rows: [], total: 2 });
  });

  it('holds fewer rows than asked when that many would pass the size limit', () => {
    const rows = Array.from({ length: 8 }, (_, index) => row(index, MCP_RESULT_MAX_BYTES / 6));
    const page = fitPage(rows, 100, { offset: 10, limit: 8 }, build);
    const shown = lengthOf(page['rows']);
    expect(shown).toBeLessThan(8);
    expect(shown).toBeGreaterThan(0);
    expect(jsonBytes(page)).toBeLessThanOrEqual(MCP_RESULT_MAX_BYTES);
    expect(pageRequest(String(page['nextCursor']))).toEqual({ offset: 10 + shown, limit: 8 });
  });

  it('refuses a row too large to answer on its own', () => {
    const huge = [row(0, MCP_RESULT_MAX_BYTES)];
    expect(() => fitPage(huge, 1, { offset: 0, limit: 3 }, build)).toThrow(
      /larger than a tool result/u,
    );
  });
});

describe('fitRecord', () => {
  it('answers a record that fits as it is', () => {
    const record = { name: 'Core', ports: [1, 2, 3] };
    expect(fitRecord(record)).toBe(record);
  });

  it('halves the longest list until the record fits, and says what it cut', () => {
    const record = {
      name: 'Closet',
      items: Array.from({ length: 64 }, (_, index) => row(index, 1500)),
      racks: [row(0, 10)],
      empty: [],
    };
    const fitted = fitRecord(record);
    expect(jsonBytes(fitted)).toBeLessThanOrEqual(MCP_RESULT_MAX_BYTES);
    const kept = lengthOf(fitted['items']);
    expect(kept).toBeLessThan(64);
    expect(fitted['racks']).toEqual(record.racks);
    expect(fitted['truncatedLists']).toEqual({ items: { shown: kept, total: 64 } });
  });

  it('refuses a record that is too large with every list cut away', () => {
    expect(() => fitRecord({ body: 'x'.repeat(MCP_RESULT_MAX_BYTES), notes: [1] })).toThrow(
      ToolFailure,
    );
  });
});

describe('isJsonObject', () => {
  it('is an object that is neither an array nor null', () => {
    expect([{}, { a: 1 }].every((value) => isJsonObject(value))).toBe(true);
    expect([[], null, 'x', 1, undefined].some((value) => isJsonObject(value))).toBe(false);
  });
});
