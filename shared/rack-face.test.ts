// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { type FacePlacement, occupiesRear, rackFaceProblem, rearUnitsUsed } from './rack-face.ts';

const front = (units: number | null): FacePlacement => ({ units, face: 'front', fullDepth: false });
const back = (units: number | null): FacePlacement => ({ units, face: 'back', fullDepth: false });
const full = (units: number | null): FacePlacement => ({ units, face: 'front', fullDepth: true });

describe('rear-face rule', () => {
  it('counts only rear and full-depth devices toward the rear', () => {
    expect(occupiesRear(front(1))).toBe(false);
    expect(occupiesRear(back(1))).toBe(true);
    expect(occupiesRear(full(1))).toBe(true);
    expect(rearUnitsUsed([front(2), back(1), full(2)])).toBe(3);
    // A device of unknown height counts as one unit.
    expect(rearUnitsUsed([back(null)])).toBe(1);
  });

  it('never constrains a front device or a rack of unknown height', () => {
    // Front stacking is left as it was: overflow is still allowed.
    expect(rackFaceProblem(2, [front(2)], front(4))).toBeNull();
    expect(rackFaceProblem(null, [full(2)], back(1))).toBeNull();
  });

  it('refuses a rear or full-depth device the rear has no room for, front untouched', () => {
    // A 4U full-depth device fills the rear of a 4U rack, blocking a second rear device.
    expect(rackFaceProblem(4, [full(4)], back(1))).toMatch(/back of this rack/iu);
    expect(rackFaceProblem(4, [full(4)], full(1))).toMatch(/full-depth/iu);
    // A shallow front device shares the same units, so it is allowed.
    expect(rackFaceProblem(4, [full(4)], front(1))).toBeNull();
    // A rear device fits while the rear has room, and is refused once it does not.
    expect(rackFaceProblem(4, [back(1)], back(2))).toBeNull();
    expect(rackFaceProblem(4, [back(3)], back(2))).toMatch(/back of this rack/iu);
  });
});
