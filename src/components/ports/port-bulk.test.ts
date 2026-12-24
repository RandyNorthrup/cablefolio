// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { EMPTY_PORT_ROW } from '../forms/item-form-state.ts';
import { applyBulk, clampRange, hasBulkChange, rangePorts } from './port-bulk.ts';

describe('clampRange', () => {
  it('orders and clamps two endpoints to the ports the device has', () => {
    expect(clampRange(13, 24, 24)).toEqual({ from: 13, to: 24 });
    // Either endpoint may come first: a Shift-click below the anchor still works.
    expect(clampRange(24, 13, 24)).toEqual({ from: 13, to: 24 });
    // A low end below 1 and a high end past the last port are pulled in.
    expect(clampRange(0, 5, 24)).toEqual({ from: 1, to: 5 });
    expect(clampRange(20, 99, 24)).toEqual({ from: 20, to: 24 });
  });

  it('is nothing when the range falls off the device or the numbers are unreal', () => {
    expect(clampRange(30, 40, 24)).toBeNull();
    expect(clampRange(1, 1, 0)).toBeNull();
    expect(clampRange(Number.NaN, 5, 24)).toBeNull();
  });
});

describe('rangePorts', () => {
  it('lists every port in the range, lowest first', () => {
    expect(rangePorts({ from: 13, to: 16 })).toEqual([13, 14, 15, 16]);
    expect(rangePorts({ from: 7, to: 7 })).toEqual([7]);
  });
});

describe('applyBulk', () => {
  it('sets only the named attributes and leaves the rest of the row alone', () => {
    const row = { ...EMPTY_PORT_ROW, number: '13', label: 'Old', connectedTo: 'AP-1' };
    const next = applyBulk(row, { vlan: '30', speed: '10G', duplex: 'half' });
    expect(next).toMatchObject({
      number: '13',
      label: 'Old',
      connectedTo: 'AP-1',
      vlan: '30',
      speed: '10G',
      duplex: 'half',
    });
  });

  it('keeps the backward-compatible PoE flag in step with the mode', () => {
    expect(applyBulk(EMPTY_PORT_ROW, { poeMode: 'auto' })).toMatchObject({
      poeMode: 'auto',
      poe: true,
    });
    expect(applyBulk({ ...EMPTY_PORT_ROW, poe: true }, { poeMode: 'off' })).toMatchObject({
      poeMode: 'off',
      poe: false,
    });
  });

  it('applies an explicit empty value, so a range can be cleared', () => {
    expect(applyBulk({ ...EMPTY_PORT_ROW, label: 'Was' }, { label: '' }).label).toBe('');
  });
});

describe('hasBulkChange', () => {
  it('is true when any attribute is named, false for an empty edit', () => {
    expect(hasBulkChange({})).toBe(false);
    expect(hasBulkChange({ label: '' })).toBe(true);
    expect(hasBulkChange({ poeMode: 'at' })).toBe(true);
  });
});
