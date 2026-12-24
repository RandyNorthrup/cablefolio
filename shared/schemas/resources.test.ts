// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  buildResourceQuery,
  cleanFilters,
  parseScope,
  RESOURCE_TABS,
  RESOURCE_TYPES,
  resourceColumns,
  resourcePageSchema,
  resourceRowSchema,
  resourceTypeSchema,
} from './resources.ts';

describe('parseScope', () => {
  it('reads a client or property scope from the wire form', () => {
    expect(parseScope('client:abc')).toEqual({ type: 'client', id: 'abc' });
    expect(parseScope('property:xyz')).toEqual({ type: 'property', id: 'xyz' });
    // An id with its own colon keeps everything after the first one.
    expect(parseScope('client:a:b')).toEqual({ type: 'client', id: 'a:b' });
  });

  it('is null for anything that is not a scope', () => {
    const missing: string | undefined = undefined;
    expect(parseScope(null)).toBeNull();
    expect(parseScope(missing)).toBeNull();
    expect(parseScope('')).toBeNull();
    expect(parseScope('room:1')).toBeNull();
    expect(parseScope('client:')).toBeNull();
    expect(parseScope('nocolon')).toBeNull();
  });
});

describe('cleanFilters', () => {
  it('keeps only real columns with a non-blank needle', () => {
    expect(
      cleanFilters('devices', { name: 'switch', bogus: 'x', serial: ' '.repeat(2), ip: '10.0' }),
    ).toEqual({ name: 'switch', ip: '10.0' });
  });

  it('is empty when nothing applies', () => {
    expect(cleanFilters('clients', { unknown: 'y', name: ' '.repeat(3) })).toEqual({});
  });
});

describe('buildResourceQuery', () => {
  it('serializes scope, sort with direction, and JSON filters', () => {
    const query = buildResourceQuery({
      scope: { type: 'client', id: 'c1' },
      sort: 'name',
      dir: 'desc',
      filters: { name: 'sw' },
    });
    const params = new URLSearchParams(query);
    expect(params.get('scope')).toBe('client:c1');
    expect(params.get('sort')).toBe('name');
    expect(params.get('dir')).toBe('desc');
    expect(params.get('filters')).toBe('{"name":"sw"}');
  });

  it('carries paging, but drops it for an export of all matching rows', () => {
    const paged = new URLSearchParams(buildResourceQuery({ page: 2, pageSize: 25 }));
    expect(paged.get('page')).toBe('2');
    expect(paged.get('size')).toBe('25');
    expect(paged.get('all')).toBeNull();

    const all = new URLSearchParams(buildResourceQuery({ page: 2, pageSize: 25, all: true }));
    expect(all.get('all')).toBe('1');
    expect(all.get('page')).toBeNull();
    expect(all.get('size')).toBeNull();
  });

  it('omits an unset scope, an empty sort, empty filters, and page zero', () => {
    expect(buildResourceQuery({ scope: null, sort: null, filters: {}, page: 0 })).toBe('');
  });
});

describe('RESOURCE_TABS', () => {
  it('describes every type with unique, non-empty column keys', () => {
    for (const type of RESOURCE_TYPES) {
      const columns = resourceColumns(type);
      expect(columns.length).toBeGreaterThan(0);
      const keys = columns.map((column) => column.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(RESOURCE_TABS[type].label).not.toBe('');
    }
  });

  it('validates against the enum and rejects an unknown type', () => {
    expect(resourceTypeSchema.safeParse('racks').success).toBe(true);
    expect(resourceTypeSchema.safeParse('gadgets').success).toBe(false);
  });
});

describe('row and page schemas', () => {
  it('accept a well-formed row and page', () => {
    const row = { id: 'r1', cells: { name: 'A' }, links: { name: '/clients/1' } };
    expect(resourceRowSchema.parse(row)).toEqual(row);
    const page = { rows: [row], total: 1, page: 0, pageSize: 50 };
    expect(resourcePageSchema.parse(page)).toEqual(page);
  });

  it('reject a row whose cells are not all strings', () => {
    expect(resourceRowSchema.safeParse({ id: 'r', cells: { n: 1 }, links: {} }).success).toBe(
      false,
    );
  });
});
