// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DROP_COLOR_HEX } from './cable.ts';
import { PLAN_ESTIMATE_DECIMALS } from './constants.ts';
import { distance, type PlanScale, readLength, type ScaleUnit } from './plan-geometry.ts';
import { CABLE_TYPE_HEX, cableTypeLegend } from './wiring-colors.ts';
import type { CableType } from './cable.ts';
import type { CableDrop, DropOrigin } from './schemas/cable-drop.ts';
import type { Connection, ConnectionMedium } from './schemas/connection.ts';
import type { PlanPointValue, PlanShape } from './schemas/plan-floor.ts';

// The connection lines a floor plan draws, derived — never duplicated — from
// the connection/drop model and the markers already placed on the floor. A
// marker names the item it stands for; a line is drawn only when both of an
// item's ends carry a marker on this floor, so the plan shows exactly the
// cabling whose two devices are pinned and nothing it cannot place.
//
// Two kinds of line, the way Patchdocs draws them:
//   - a cable RUN (a cable run) is the fixed building cabling, drawn dashed
//     between the two devices it lands on;
//   - a patch/user LINK (a direct connection, carrying no run of its own) is
//     the cord a technician plugs, drawn solid between the two devices.
// A link carried over a run reads its cable off that run, so the run's dashed
// line already stands for it and it is not drawn a second time.
//
// Every line is colored by its cable type from the one wiring key
// (shared/wiring-colors.ts), so the plan, the wiring map, and the report agree.
// This module is pure: no DOM, no fetch, no color it invents of its own.

/** A wired link is a physical cable on the plan; mesh and VPN are not drawn. */
const WIRED_MEDIA: ReadonlySet<ConnectionMedium> = new Set<ConnectionMedium>(['cable', 'fiber']);

/** One connection or run drawn on the plan, between two pinned devices. */
export interface PlanLine {
  /** Stable id: `run:<dropId>` or `link:<connectionId>`, so a trace can name it. */
  readonly id: string;
  /** A run is the dashed building cabling; a link is a solid patch/user cord. */
  readonly kind: 'run' | 'link';
  readonly from: PlanPointValue;
  readonly to: PlanPointValue;
  /** The cable category, when known; a link with no cable of its own has none. */
  readonly cableType: CableType | null;
  /** The resolved stroke hex for the cable type, or null to fall back to the plan's default. */
  readonly color: string | null;
  /** What the line stands for, for a title and an accessible name. */
  readonly label: string;
  /** The item at each end, so a trace can walk device to device. */
  readonly itemA: string;
  readonly itemB: string;
}

/** What a run line's id is built from, so it can be read back to its run. */
const RUN_LINE_PREFIX = 'run:';

/**
 * The run a line stands for, or null for a patch/user link — a link is a cable
 * between two nodes rather than a node of its own, so nothing on the plan can
 * open or describe it.
 */
export function lineDropId(line: PlanLine): string | null {
  return line.kind === 'run' ? line.id.slice(RUN_LINE_PREFIX.length) : null;
}

/** A row of the plan's cable key: a cable type actually drawn, with its color. */
export interface PlanLegendRow {
  readonly type: CableType;
  readonly label: string;
  readonly color: string;
}

export interface PlanLines {
  readonly lines: readonly PlanLine[];
  readonly legend: readonly PlanLegendRow[];
}

/** The point a marker stands at, when it names an item; null for anything else. */
function itemMarkerPoints(shapes: readonly PlanShape[]): ReadonlyMap<string, PlanPointValue> {
  const points = new Map<string, PlanPointValue>();
  for (const shape of shapes) {
    const point = shape.points[0];
    if (
      shape.kind === 'marker' &&
      shape.nodeType === 'item' &&
      shape.nodeId !== null &&
      point !== undefined &&
      !points.has(shape.nodeId)
    ) {
      points.set(shape.nodeId, point);
    }
  }
  return points;
}

/** The item a drop end lands on, or null when the end is a room, a rack, or absent. */
function endItemId(node: DropOrigin | null): string | null {
  return node !== null && node.type === 'item' ? node.id : null;
}

/** Whether two points are the same spot, so a zero-length line is never drawn. */
function samePoint(a: PlanPointValue, b: PlanPointValue): boolean {
  return a.x === b.x && a.y === b.y;
}

/** Where a run's two ends sit on this floor: the items it lands on, and their markers. */
interface PinnedEnds {
  readonly itemA: string;
  readonly itemB: string;
  readonly from: PlanPointValue;
  readonly to: PlanPointValue;
}

/**
 * The two ends of a run as this floor can place them, or null when it cannot:
 * an end that is a room, a rack, or absent, the same device at both ends, an
 * end with no marker on this floor, or two markers on one spot. It is the one
 * rule for what the plan may say about a run, so the line it draws and the
 * length it estimates are about exactly the same runs.
 */
function pinnedDropEnds(
  drop: CableDrop,
  points: ReadonlyMap<string, PlanPointValue>,
): PinnedEnds | null {
  const itemA = endItemId(drop.fromNode);
  const itemB = endItemId(drop.toNode);
  if (itemA === null || itemB === null || itemA === itemB) {
    return null;
  }
  const from = points.get(itemA);
  const to = points.get(itemB);
  if (from === undefined || to === undefined || samePoint(from, to)) {
    return null;
  }
  return { itemA, itemB, from, to };
}

/**
 * The lines a floor draws: a dashed run for every cable run whose two devices
 * are both pinned on the floor, and a solid link for every direct patch/user
 * cable (a wired connection carrying no run) whose two devices are both pinned.
 * The legend names only the cable types actually drawn, in the fixed order.
 */
export function planConnectionLines(
  shapes: readonly PlanShape[],
  connections: readonly Connection[],
  drops: readonly CableDrop[],
): PlanLines {
  const points = itemMarkerPoints(shapes);
  const lines: PlanLine[] = [];
  const types: CableType[] = [];

  for (const drop of drops) {
    const ends = pinnedDropEnds(drop, points);
    if (ends === null) {
      continue;
    }
    types.push(drop.cableType);
    lines.push({
      id: `${RUN_LINE_PREFIX}${drop.id}`,
      kind: 'run',
      from: ends.from,
      to: ends.to,
      cableType: drop.cableType,
      color: CABLE_TYPE_HEX[drop.cableType],
      label: drop.label,
      itemA: ends.itemA,
      itemB: ends.itemB,
    });
  }

  for (const connection of connections) {
    // A run-carried link is the same cable as its run, already drawn dashed.
    if (connection.dropId !== null || !WIRED_MEDIA.has(connection.medium)) {
      continue;
    }
    const a = connection.a.itemId;
    const b = connection.b.itemId;
    if (a === b) {
      continue;
    }
    const from = points.get(a);
    const to = points.get(b);
    if (from === undefined || to === undefined || samePoint(from, to)) {
      continue;
    }
    if (connection.cableType !== null) {
      types.push(connection.cableType);
    }
    lines.push({
      id: `link:${connection.id}`,
      kind: 'link',
      from,
      to,
      cableType: connection.cableType,
      // A link with its own chosen color draws in it, overriding the cable-type
      // color; otherwise it falls back to the cable type's.
      color:
        connection.color === null
          ? connection.cableType === null
            ? null
            : CABLE_TYPE_HEX[connection.cableType]
          : DROP_COLOR_HEX[connection.color],
      label: connection.label,
      itemA: a,
      itemB: b,
    });
  }

  return { lines, legend: cableTypeLegend(types) };
}

/**
 * The chain of lines connected to one device: every line reachable from
 * `itemId` by walking device to device across the drawn lines. Selecting a
 * marker overlays this chain, so a technician sees a run's whole route — the
 * panel, the patch, and the device at its end — highlighted at once. An id
 * with no line of its own gives an empty set.
 */
export function chainFrom(lines: readonly PlanLine[], itemId: string): ReadonlySet<string> {
  const reached = new Set<string>();
  const frontier = [itemId];
  const seen = new Set<string>([itemId]);
  while (frontier.length > 0) {
    const current = frontier.pop();
    for (const line of lines) {
      if (line.itemA !== current && line.itemB !== current) {
        continue;
      }
      reached.add(line.id);
      const next = line.itemA === current ? line.itemB : line.itemA;
      if (!seen.has(next)) {
        seen.add(next);
        frontier.push(next);
      }
    }
  }
  return reached;
}

/**
 * A run's length read off a floor's plan: the straight line between the two
 * devices it lands on, in plan units and in the floor's real units.
 */
export interface PlanLengthEstimate {
  readonly dropId: string;
  /** The straight-line distance between the two pinned ends, in plan units. */
  readonly units: number;
  /** That distance read through the floor's scale, rounded for a length field. */
  readonly length: number;
  readonly unit: ScaleUnit;
}

/**
 * What the plan can say about the length of each run, keyed by run id. A run is
 * estimated only when the floor has a scale and both of its ends carry a marker
 * on that floor, because those are exactly the facts the number is derived
 * from; anything else gets no entry rather than a guess dressed up as a
 * measurement.
 *
 * The estimate is the straight line between the two markers. It is the
 * shortest a cable could be and never the route it actually takes, so it is
 * offered for a person to accept rather than written, and the history says
 * where an accepted number came from.
 */
export function planRunLengths(
  shapes: readonly PlanShape[],
  scale: PlanScale | null,
  drops: readonly CableDrop[],
): Map<string, PlanLengthEstimate> {
  const estimates = new Map<string, PlanLengthEstimate>();
  if (scale === null) {
    return estimates;
  }
  const points = itemMarkerPoints(shapes);
  for (const drop of drops) {
    const ends = pinnedDropEnds(drop, points);
    if (ends === null) {
      continue;
    }
    const units = distance(ends.from, ends.to);
    const real = readLength(units, scale);
    if (real === null) {
      continue;
    }
    estimates.set(drop.id, {
      dropId: drop.id,
      units,
      length: Math.round(real * PLAN_ESTIMATE_DECIMALS) / PLAN_ESTIMATE_DECIMALS,
      unit: scale.unit,
    });
  }
  return estimates;
}
