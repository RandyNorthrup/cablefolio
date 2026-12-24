// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { STOCK_PLACE_NOTES_MAX_LENGTH } from '../constants.ts';
import {
  DEFAULT_STOCK_PLACE_KIND,
  describeStockPlace,
  NO_STOCK_PLACE,
  type StockPlace,
  stockMoveSchema,
  stockMoveSummary,
  stockPlaceInputSchema,
  stockPlaceName,
  stockPlacePatchSchema,
} from './stock-place.ts';

// Stock places: what the form accepts, and how a movement and a place read once
// they are recorded.

const AT = '2026-09-15T00:00:00.000Z';
const WAREHOUSE: StockPlace = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Main warehouse',
  kind: 'warehouse',
  notes: 'Bay 3',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};
const VAN: StockPlace = {
  ...WAREHOUSE,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Van 2',
  kind: 'van',
  notes: '',
};

describe('stockPlaceInputSchema', () => {
  it('fills the kind and the notes a form leaves out, and trims the name', () => {
    expect(z.parse(stockPlaceInputSchema, { name: '  Van 2  ' })).toEqual({
      name: 'Van 2',
      kind: DEFAULT_STOCK_PLACE_KIND,
      notes: '',
    });
  });

  it('refuses a blank name, a kind it does not know, and notes past the ceiling', () => {
    expect(z.safeParse(stockPlaceInputSchema, { name: ' '.repeat(3) }).success).toBe(false);
    expect(z.safeParse(stockPlaceInputSchema, { name: 'Shed', kind: 'barn' }).success).toBe(false);
    expect(
      z.safeParse(stockPlaceInputSchema, {
        name: 'Shed',
        notes: 'x'.repeat(STOCK_PLACE_NOTES_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    // The ceiling itself is allowed.
    expect(
      z.safeParse(stockPlaceInputSchema, {
        name: 'Shed',
        notes: 'x'.repeat(STOCK_PLACE_NOTES_MAX_LENGTH),
      }).success,
    ).toBe(true);
  });

  it('lets a patch name one field alone, and still checks it', () => {
    expect(z.parse(stockPlacePatchSchema, { notes: 'Rack 4' })).toEqual({ notes: 'Rack 4' });
    expect(z.safeParse(stockPlacePatchSchema, { kind: 'barn' }).success).toBe(false);
  });
});

describe('stockMoveSchema', () => {
  it('takes a place or none, and refuses anything else', () => {
    expect(z.parse(stockMoveSchema, { stockPlaceId: null })).toEqual({ stockPlaceId: null });
    expect(z.parse(stockMoveSchema, { stockPlaceId: VAN.id })).toEqual({ stockPlaceId: VAN.id });
    expect(z.safeParse(stockMoveSchema, { stockPlaceId: 'Van 2' }).success).toBe(false);
    expect(z.safeParse(stockMoveSchema, {}).success).toBe(false);
  });
});

describe('stockMoveSummary', () => {
  it('names both ends, and says "nowhere" for an end that is empty', () => {
    expect(stockMoveSummary('Main warehouse', 'Van 2')).toBe('From Main warehouse to Van 2');
    expect(stockMoveSummary('', 'Van 2')).toBe(`From ${NO_STOCK_PLACE} to Van 2`);
    expect(stockMoveSummary('Van 2', '')).toBe(`From Van 2 to ${NO_STOCK_PLACE}`);
  });
});

describe('describeStockPlace', () => {
  it('reads the kind with what is written about it, and leaves out a blank note', () => {
    expect(describeStockPlace(WAREHOUSE)).toBe('Warehouse · Bay 3');
    expect(describeStockPlace(VAN)).toBe('Van');
  });
});

describe('stockPlaceName', () => {
  it('names the place a device is in, and stays blank for none or a list not yet loaded', () => {
    expect(stockPlaceName([WAREHOUSE, VAN], VAN.id)).toBe('Van 2');
    expect(stockPlaceName([WAREHOUSE, VAN], null)).toBe('');
    // A place the list does not hold yet leaves the fact blank rather than
    // inventing a name for it.
    expect(stockPlaceName([], VAN.id)).toBe('');
  });
});
