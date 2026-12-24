// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { PathwayView } from './schemas/pathway.ts';

// The rules a pathway's fill is judged by, shared so the pathways page, the
// dashboard, the attention list, and the report all read a pathway's fill the
// same way.

/** How many runs thread a pathway. */
export function pathwayFill(pathway: Pick<PathwayView, 'runs'>): number {
  return pathway.runs.length;
}

/**
 * Whether a pathway holds more runs than its capacity allows. A pathway with
 * no capacity recorded (0) has no ceiling, so it is never over: there is
 * nothing to measure the fill against.
 */
export function pathwayOverCapacity(pathway: Pick<PathwayView, 'runs' | 'capacity'>): boolean {
  return pathway.capacity > 0 && pathwayFill(pathway) > pathway.capacity;
}

/** "3 of 4 cables", or "3 cables" when no capacity is set. */
export function pathwayFillText(pathway: Pick<PathwayView, 'runs' | 'capacity'>): string {
  const fill = pathwayFill(pathway);
  // The noun agrees with the number it follows: the capacity in the "of" form,
  // the fill on its own, so "1 of 2 cables" and "1 cable" both read right.
  if (pathway.capacity === 0) {
    return `${String(fill)} ${fill === 1 ? 'cable' : 'cables'}`;
  }
  return `${String(fill)} of ${String(pathway.capacity)} ${pathway.capacity === 1 ? 'cable' : 'cables'}`;
}
