// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { pathwayFill, pathwayFillText, pathwayOverCapacity } from './pathways.ts';
import type { PathwayView } from './schemas/pathway.ts';

// A pathway's fill: the count of its runs, judged against its capacity, with no
// ceiling when the capacity is left at zero.

const AT = '2026-09-01T00:00:00.000Z';

function pathway(capacity: number, runs: number): PathwayView {
  return {
    id: 'p',
    propertyId: 'pr',
    name: 'Riser A',
    kind: 'conduit',
    capacity,
    tradeSize: '',
    notes: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    runs: Array.from({ length: runs }, (_, index) => ({
      dropId: `d${String(index)}`,
      cableId: `CBL-000${String(index)}`,
      label: `D-${String(index)}`,
    })),
  };
}

describe('pathway fill', () => {
  it('counts the runs threaded through a pathway', () => {
    expect(pathwayFill(pathway(4, 3))).toBe(3);
  });

  it('is over capacity only when the fill passes a non-zero capacity', () => {
    expect(pathwayOverCapacity(pathway(4, 3))).toBe(false);
    expect(pathwayOverCapacity(pathway(4, 5))).toBe(true);
    // A capacity of zero has no ceiling.
    expect(pathwayOverCapacity(pathway(0, 9))).toBe(false);
  });

  it('reads its fill with the capacity, or on its own when none is set', () => {
    expect(pathwayFillText(pathway(4, 3))).toBe('3 of 4 cables');
    expect(pathwayFillText(pathway(0, 1))).toBe('1 cable');
    expect(pathwayFillText(pathway(0, 0))).toBe('0 cables');
  });
});
