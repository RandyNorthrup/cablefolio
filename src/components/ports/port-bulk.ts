// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_PORT_POE_MODE } from '../../../shared/constants.ts';
import type { PortRow } from '../forms/item-form-state.ts';

// Set VLAN, PoE mode, speed, or label across a range of ports in one action.
// The selection is a contiguous range ("13–24"), chosen by Shift-clicking the
// faceplate or by the first/last control in the edit table. These pieces are
// pure so the range math and the field-by-field apply are tested without the
// DOM; the page reuses the same per-port draft to save, so every single-port
// edit path is untouched.

/** A contiguous run of ports, inclusive of both ends. */
export interface PortRange {
  readonly from: number;
  readonly to: number;
}

/** The port attributes a bulk edit can set; an absent key is left as it was. */
export interface BulkChanges {
  readonly label?: string;
  readonly vlan?: string;
  readonly speed?: string;
  readonly duplex?: string;
  readonly poeMode?: string;
}

/**
 * The range two port numbers make, ordered and clamped to 1..capacity, or null
 * when nothing sensible remains (a device with no ports, or a range wholly
 * past the last port). Either endpoint may be given first, so Shift-clicking a
 * lower port after a higher one still selects the run between them.
 */
export function clampRange(a: number, b: number, capacity: number): PortRange | null {
  if (!Number.isFinite(a) || !Number.isFinite(b) || capacity < 1) {
    return null;
  }
  const from = Math.max(1, Math.min(a, b));
  const to = Math.min(capacity, Math.max(a, b));
  return from > to ? null : { from, to };
}

/** The port numbers a range covers, lowest first. */
export function rangePorts(range: PortRange): number[] {
  return Array.from({ length: range.to - range.from + 1 }, (_unused, at) => range.from + at);
}

/**
 * One port row with a bulk edit applied: only the attributes the edit names
 * are changed, the rest kept exactly as the row had them. Setting the PoE
 * mode keeps the backward-compatible `poe` flag in step, the way the per-port
 * table does, so a bulk change and a single edit save the same shape.
 */
export function applyBulk(row: PortRow, changes: BulkChanges): PortRow {
  return {
    ...row,
    ...(changes.label === undefined ? {} : { label: changes.label }),
    ...(changes.vlan === undefined ? {} : { vlan: changes.vlan }),
    ...(changes.speed === undefined ? {} : { speed: changes.speed }),
    ...(changes.duplex === undefined ? {} : { duplex: changes.duplex }),
    ...(changes.poeMode === undefined
      ? {}
      : { poeMode: changes.poeMode, poe: changes.poeMode !== DEFAULT_PORT_POE_MODE }),
  };
}

/** Whether a bulk edit names any attribute to set; an empty one changes nothing. */
export function hasBulkChange(changes: BulkChanges): boolean {
  return (
    changes.label !== undefined ||
    changes.vlan !== undefined ||
    changes.speed !== undefined ||
    changes.duplex !== undefined ||
    changes.poeMode !== undefined
  );
}
