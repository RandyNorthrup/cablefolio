// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  CAPACITY_BAND_LABELS,
  CAPACITY_LEGEND,
  capacityBand,
  capacityText,
  countBand,
} from './capacity.ts';

// One scale for every "how full is it" figure, so a full rack and a full patch
// panel read the same wherever they are drawn.

describe('capacityBand', () => {
  it('says nothing was recorded rather than calling an unsized thing empty', () => {
    expect(capacityBand(0, null)).toBe('unknown');
    expect(capacityBand(3, null)).toBe('unknown');
    // A zero total is the same absence, not a division waiting to happen.
    expect(capacityBand(3, 0)).toBe('unknown');
  });

  it('reads the bands off the fractions of the total', () => {
    expect(capacityBand(0, 42)).toBe('empty');
    expect(capacityBand(4, 42)).toBe('light');
    expect(capacityBand(26, 42)).toBe('busy');
    expect(capacityBand(40, 42)).toBe('full');
    expect(capacityBand(42, 42)).toBe('full');
  });

  it('says over capacity rather than clamping to full', () => {
    // A rack can hold more than it is rated for, and the map should say so.
    expect(capacityBand(44, 42)).toBe('over');
  });
});

describe('countBand', () => {
  it('reads a plain count against the busiest of its peers', () => {
    expect(countBand(0, 10)).toBe('empty');
    expect(countBand(7, 10)).toBe('busy');
    expect(countBand(10, 10)).toBe('full');
  });

  it('says nothing when there is nothing to compare against', () => {
    expect(countBand(0, 0)).toBe('unknown');
    expect(countBand(4, 0)).toBe('unknown');
  });
});

describe('capacityText', () => {
  it('writes the used-of-total figure with its unit, and an em dash for no total', () => {
    expect(capacityText(8, 12, 'U')).toBe('8 of 12U');
    expect(capacityText(3, 4)).toBe('3 of 4');
    expect(capacityText(3, null)).toBe('—');
  });
});

describe('CAPACITY_LEGEND', () => {
  it('names every band that is a level of fullness, and leaves out the one that is not', () => {
    expect(CAPACITY_LEGEND.map((row) => row.band)).toEqual([
      'empty',
      'light',
      'busy',
      'full',
      'over',
    ]);
    expect(CAPACITY_LEGEND.every((row) => row.label === CAPACITY_BAND_LABELS[row.band])).toBe(true);
  });
});
