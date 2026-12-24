// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CABLE_TYPE_LABELS, type CableType } from './cable.ts';
import { ITEM_TYPE_DEFINITIONS, type ItemType } from './item-types.ts';
import type { MaterialRow, WorkOrderLineView } from './schemas/work-order.ts';

// The material list of a work order: what to bring, worked out from the lines.
// Devices group by make and model within a type ("Ubiquiti USW-24-PoE × 3,
// Switch"); cable runs group by cable type, with the lengths added up where
// they are recorded, in the unit the runs carry. A checklist brings nothing.

function typeLabel(type: string): string {
  return type in ITEM_TYPE_DEFINITIONS ? ITEM_TYPE_DEFINITIONS[type as ItemType].label : type;
}

function cableLabel(cableType: string): string {
  return cableType in CABLE_TYPE_LABELS ? CABLE_TYPE_LABELS[cableType as CableType] : cableType;
}

interface Tally {
  readonly label: string;
  readonly detail: string;
  count: number;
  length: number;
  unit: string;
  unknownLengths: number;
}

/** One row per make/model within a type, then one per cable type, in the order first listed. */
export function materialList(lines: readonly WorkOrderLineView[]): MaterialRow[] {
  const tallies = new Map<string, Tally>();
  for (const { subject } of lines) {
    if (subject.item !== undefined) {
      const { type, make, model } = subject.item;
      const product = `${make} ${model}`.trim();
      const key = `item|${type}|${product.toLowerCase()}`;
      const tally = tallies.get(key) ?? {
        label: product === '' ? typeLabel(type) : product,
        detail: typeLabel(type),
        count: 0,
        length: 0,
        unit: '',
        unknownLengths: 0,
      };
      tally.count += 1;
      tallies.set(key, tally);
    } else if (subject.drop !== undefined) {
      const { cableType, lengthValue, lengthUnit } = subject.drop;
      const key = `drop|${cableType}`;
      const tally = tallies.get(key) ?? {
        label: cableLabel(cableType),
        detail: '',
        count: 0,
        length: 0,
        unit: lengthUnit,
        unknownLengths: 0,
      };
      tally.count += 1;
      if (lengthValue === null) {
        tally.unknownLengths += 1;
      } else {
        tally.length += lengthValue;
      }
      tallies.set(key, tally);
    }
  }
  return [...tallies.values()].map((tally) => ({
    label: tally.label,
    count: tally.count,
    detail:
      tally.unit === '' && tally.length === 0 && tally.unknownLengths === 0
        ? tally.detail
        : runDetail(tally),
  }));
}

/** "48 m of cable, 1 run unmeasured": the cable to bring for a run row. */
function runDetail(tally: Tally): string {
  const parts: string[] = [];
  if (tally.length > 0) {
    parts.push(`${String(tally.length)} ${tally.unit} of cable`);
  }
  if (tally.unknownLengths > 0) {
    parts.push(
      `${String(tally.unknownLengths)} ${tally.unknownLengths === 1 ? 'run' : 'runs'} unmeasured`,
    );
  }
  return parts.join(', ');
}

/** How one work-order line stands against the close gate. */
export type WorkOrderLineCloseStatus = 'verified' | 'edited' | 'complete' | 'pending';

/** Whether a work-order line points to a record that can be stamped verified on close. */
export function canVerifyWorkOrderLine(line: WorkOrderLineView): boolean {
  return line.kind === 'item' || line.kind === 'drop';
}

/**
 * Close-gate status for one work-order line relative to when the order opened:
 * - A checklist is complete when it has zero steps or every step is resolved.
 * - A device or cable run is verified when `verifiedAt >= orderCreatedAt`, or
 *   edited when `updatedAt > orderCreatedAt`.
 * - Everything else is `pending` and asks to be edited, verified, or explained.
 */
export function lineCloseStatus(
  line: WorkOrderLineView,
  orderCreatedAt: string,
): WorkOrderLineCloseStatus {
  const { subject } = line;
  if (subject.kind === 'checklist') {
    const progress = subject.checklist;
    return progress !== undefined && (progress.total === 0 || progress.done >= progress.total)
      ? 'complete'
      : 'pending';
  }
  if (
    subject.verifiedAt !== null &&
    subject.verifiedAt !== undefined &&
    subject.verifiedAt >= orderCreatedAt
  ) {
    return 'verified';
  }
  if (
    subject.updatedAt !== null &&
    subject.updatedAt !== undefined &&
    subject.updatedAt > orderCreatedAt
  ) {
    return 'edited';
  }
  return 'pending';
}

/** Lines whose underlying record has not been edited, verified, or completed since the order opened. */
export function unaddressedWorkOrderLines(
  lines: readonly WorkOrderLineView[],
  orderCreatedAt: string,
): WorkOrderLineView[] {
  return lines.filter((line) => lineCloseStatus(line, orderCreatedAt) === 'pending');
}

/** Unaddressed lines still awaiting verification or a close reason after checking `verifyLineIds`. */
export function remainingUnaddressedLines(
  lines: readonly WorkOrderLineView[],
  orderCreatedAt: string,
  verifyLineIds: ReadonlySet<string>,
): WorkOrderLineView[] {
  return unaddressedWorkOrderLines(lines, orderCreatedAt).filter(
    (line) => !(canVerifyWorkOrderLine(line) && verifyLineIds.has(line.id)),
  );
}
