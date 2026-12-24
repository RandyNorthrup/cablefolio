// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { rackPositionLabel } from '../rack-layout.ts';
import {
  landingSpan,
  rackReservationInputSchema,
  rangesOverlap,
  reservationClash,
  reservationRangeLabel,
  reservationRangeOk,
} from './rack-reservation.ts';

describe('rack reservation input', () => {
  it('defaults the owner to empty and keeps the range and label', () => {
    const parsed = z.parse(rackReservationInputSchema, {
      startUnit: 5,
      endUnit: 7,
      label: '  Future switch  ',
    });
    expect(parsed).toEqual({ startUnit: 5, endUnit: 7, label: 'Future switch', owner: '' });
  });

  it('refuses a unit out of range, a blank label, and a non-integer unit', () => {
    for (const bad of [
      { startUnit: 0, endUnit: 3, label: 'A' },
      { startUnit: 1, endUnit: 200, label: 'B' },
      { startUnit: 1, endUnit: 2, label: '' },
    ]) {
      expect(z.safeParse(rackReservationInputSchema, bad).success).toBe(false);
    }
  });
});

describe('reservationRangeOk', () => {
  it('accepts an ordered range and a single unit, rejects a backwards one', () => {
    expect(reservationRangeOk({ startUnit: 3, endUnit: 7 })).toBe(true);
    expect(reservationRangeOk({ startUnit: 4, endUnit: 4 })).toBe(true);
    expect(reservationRangeOk({ startUnit: 7, endUnit: 3 })).toBe(false);
  });
});

describe('rangesOverlap', () => {
  it('is true when the ranges touch or cross, false when they are apart', () => {
    expect(rangesOverlap({ startUnit: 1, endUnit: 3 }, { startUnit: 3, endUnit: 5 })).toBe(true);
    expect(rangesOverlap({ startUnit: 1, endUnit: 3 }, { startUnit: 4, endUnit: 5 })).toBe(false);
    expect(rangesOverlap({ startUnit: 2, endUnit: 8 }, { startUnit: 4, endUnit: 5 })).toBe(true);
  });
});

describe('reservationRangeLabel', () => {
  it('reads one unit as U5 and a wider range highest-first', () => {
    expect(reservationRangeLabel({ startUnit: 5, endUnit: 5 })).toBe('U5');
    expect(reservationRangeLabel({ startUnit: 5, endUnit: 7 })).toBe('U7–5');
  });

  it('reads the range in the numbering of a rack counted from the top, top first', () => {
    const top = { from: 'top', rows: 42 } as const;
    expect(reservationRangeLabel({ startUnit: 5, endUnit: 7 }, top)).toBe('U36–38');
    expect(reservationRangeLabel({ startUnit: 42, endUnit: 42 }, top)).toBe('U1');
    // Counted from the bottom, the same range reads as stored.
    expect(reservationRangeLabel({ startUnit: 5, endUnit: 7 }, { from: 'bottom', rows: 42 })).toBe(
      'U7–5',
    );
  });

  it('writes a range the way a device in those units is placed', () => {
    // One form for every U range: a reservation of U33–32 and a device at
    // U33–32 read the same, on either numbering, rather than "U33–U32" beside "U33–32".
    const range = { startUnit: 32, endUnit: 33 };
    const position = { topUnit: 33, bottomUnit: 32 };
    const top = { from: 'top', rows: 42 } as const;
    expect(reservationRangeLabel(range)).toBe(rackPositionLabel(position));
    expect(reservationRangeLabel(range)).toBe('U33–32');
    expect(reservationRangeLabel(range, top)).toBe(rackPositionLabel(position, top));
    expect(reservationRangeLabel(range, top)).toBe('U10–11');
    expect(reservationRangeLabel(range)).not.toBe('U33–U32');
  });
});

describe('landingSpan', () => {
  it('places a new device below what is mounted, counting from the bottom', () => {
    // A 2U device added to a 24U rack with 10U used lands at U14 down to U13.
    expect(landingSpan(10, 24, 2)).toEqual({ startUnit: 13, endUnit: 14 });
  });

  it('is null when the rack has no height, so no unit can be named', () => {
    expect(landingSpan(3, null, 1)).toBeNull();
  });
});

describe('reservationClash', () => {
  const reservations = [
    { startUnit: 5, endUnit: 7, label: 'Future switch' },
    { startUnit: 12, endUnit: 12, label: 'AV' },
  ];
  it('finds the reservation a landing span runs into, or null when clear', () => {
    expect(reservationClash(reservations, { startUnit: 6, endUnit: 6 })?.label).toBe(
      'Future switch',
    );
    expect(reservationClash(reservations, { startUnit: 1, endUnit: 2 })).toBeNull();
  });
});
