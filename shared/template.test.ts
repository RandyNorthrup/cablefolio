// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  computePortNumbers,
  emptyLayout,
  emptyPortGroup,
  facePortCount,
  portGroupCount,
} from './template.ts';
import type { PortGroup } from './schemas/template-layout.ts';

const group = (over: Partial<PortGroup>): PortGroup => ({ ...emptyPortGroup(), ...over });

describe('computePortNumbers', () => {
  it('counts left to right, row by row, from the start number', () => {
    const ports = computePortNumbers(
      group({ rows: 2, cols: 2, startNumber: 1, prefix: 'SW', direction: 'ltr' }),
    );
    expect(ports.map((port) => port.number)).toEqual([1, 2, 3, 4]);
    expect(ports.map((port) => `${String(port.row)}:${String(port.col)}`)).toEqual([
      '0:0',
      '0:1',
      '1:0',
      '1:1',
    ]);
    expect(ports.at(0)?.name).toBe('SW1');
  });

  it('counts top to bottom, column by column', () => {
    const ports = computePortNumbers(
      group({ rows: 2, cols: 2, startNumber: 10, prefix: '', direction: 'ttb' }),
    );
    expect(ports.map((port) => port.number)).toEqual([10, 11, 12, 13]);
    expect(ports.map((port) => `${String(port.row)}:${String(port.col)}`)).toEqual([
      '0:0',
      '1:0',
      '0:1',
      '1:1',
    ]);
  });

  it('upper-cases the computed name only when the layout enforces it', () => {
    expect(computePortNumbers(group({ prefix: 'sw', startNumber: 1 })).at(0)?.name).toBe('sw1');
    expect(computePortNumbers(group({ prefix: 'sw', startNumber: 1 }), true).at(0)?.name).toBe(
      'SW1',
    );
  });

  it('counts a group and a face', () => {
    expect(portGroupCount(group({ rows: 2, cols: 24 }))).toBe(48);
    expect(
      facePortCount({
        groups: [group({ rows: 1, cols: 4 }), group({ rows: 1, cols: 2 })],
        texts: [],
        icons: [],
      }),
    ).toBe(6);
    expect(facePortCount(emptyLayout().front)).toBe(0);
  });
});
