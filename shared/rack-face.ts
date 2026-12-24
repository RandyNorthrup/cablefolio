// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { ItemFace } from './schemas/item.ts';

// The rear-face rule. A full-depth device occupies both faces of the rack; a
// shallow device sits on one, so a shallow front device and a shallow rear
// device can share the same units. What a rear device may not do is sit where
// the rear is already taken — by another rear device or by a full-depth one —
// which is "a rear port blocks a second rear device".
//
// The elevation stacks items in order rather than at fixed U positions
// (rack-layout.ts), so this rule is expressed as rear capacity: the units a
// rack's rear holds may not exceed its height. A front device never touches
// the rear, so front stacking is left exactly as it was (overflow allowed);
// only a rear or full-depth placement is checked, and only when the rack's
// height is known.

const DEFAULT_UNITS = 1;

/** Where a device sits for the purpose of the rear rule. */
export interface FacePlacement {
  readonly units: number | null;
  readonly face: ItemFace;
  readonly fullDepth: boolean;
}

function unitsOf(units: number | null): number {
  return units ?? DEFAULT_UNITS;
}

/** Whether a placement occupies the rear: a rear device, or a full-depth one. */
export function occupiesRear(placement: FacePlacement): boolean {
  return placement.fullDepth || placement.face === 'back';
}

/** Units the rear of a rack holds: every rear or full-depth device between them. */
export function rearUnitsUsed(items: readonly FacePlacement[]): number {
  return items
    .filter((item) => occupiesRear(item))
    .reduce((sum, item) => sum + unitsOf(item.units), 0);
}

/**
 * Why `incoming` cannot be placed on the rear of a rack whose other items are
 * `others` (the incoming item already removed), or null when it can. A front
 * device is never refused; a rear or full-depth one is refused when the rear
 * would then hold more units than the rack is tall.
 */
export function rackFaceProblem(
  rackUnits: number | null,
  others: readonly FacePlacement[],
  incoming: FacePlacement,
): string | null {
  if (!occupiesRear(incoming) || rackUnits === null) {
    return null;
  }
  const otherRear = rearUnitsUsed(others);
  const used = otherRear + unitsOf(incoming.units);
  if (used <= rackUnits) {
    return null;
  }
  const free = Math.max(0, rackUnits - otherRear);
  const need = unitsOf(incoming.units);
  return `The back of this rack has ${String(free)}U free; ${
    incoming.fullDepth ? 'a full-depth' : 'a rear'
  } device needs ${String(need)}U`;
}
