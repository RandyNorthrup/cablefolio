// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ITEM_TYPE_DEFINITIONS, ITEM_TYPES, type ItemType } from './item-types.ts';
import { formatFigure } from './number-format.ts';
import { plural } from './plural.ts';
import { rackLayout } from './rack-layout.ts';
import { itemsIn, walkRooms } from './tree.ts';
import type { Item } from './schemas/item.ts';
import type { PropertyTree, RoomTree } from './schemas/responses.ts';

// "At a glance" figures for a client, a property, or a room: how many of
// each device and rack part, how many rooms, racks, and drops, and how much
// cable the drops add up to. Computed from the client tree, so the pages and
// the report always agree.

export interface TreeSummary {
  readonly rooms: number;
  readonly racks: number;
  readonly items: number;
  readonly drops: number;
  /** Items per type, only types that occur, in registry order. */
  readonly byType: ReadonlyMap<ItemType, number>;
  /** Cable length as entered, per unit. */
  readonly cableFeet: number;
  readonly cableMeters: number;
  readonly dropsWithoutLength: number;
  /** Rack units across racks whose height is known, and how many are taken. */
  readonly rackUnits: number;
  readonly rackUnitsUsed: number;
}

const FEET_PER_METER = 3.28084;
/** Figures under 100 keep one decimal. */
const ONE_DECIMAL = 10;
const WHOLE_FROM = 100;

interface Tally {
  rooms: number;
  racks: number;
  items: number;
  drops: number;
  byType: Map<ItemType, number>;
  cableFeet: number;
  cableMeters: number;
  dropsWithoutLength: number;
  rackUnits: number;
  rackUnitsUsed: number;
}

function tally(rooms: readonly RoomTree[], inventory: readonly Item[]): Tally {
  const out = emptyTally();
  walkRooms(rooms, '', (room) => {
    out.rooms += 1;
    out.racks += room.racks.length;
    for (const rack of room.racks) {
      if (rack.rack.units !== null) {
        out.rackUnits += rack.rack.units;
        out.rackUnitsUsed += rackLayout(rack.rack.units, rack.items).used;
      }
    }
    for (const drop of room.drops) {
      out.drops += 1;
      if (drop.lengthValue === null) {
        out.dropsWithoutLength += 1;
      } else if (drop.lengthUnit === 'm') {
        out.cableMeters += drop.lengthValue;
      } else {
        out.cableFeet += drop.lengthValue;
      }
    }
  });
  for (const item of [...itemsIn(rooms).map((entry) => entry.item), ...inventory]) {
    out.items += 1;
    out.byType.set(item.type, (out.byType.get(item.type) ?? 0) + 1);
  }
  return out;
}

function finish(tally: Tally): TreeSummary {
  const ordered = new Map<ItemType, number>();
  for (const type of ITEM_TYPES) {
    const count = tally.byType.get(type);
    if (count !== undefined && count > 0) {
      ordered.set(type, count);
    }
  }
  return { ...tally, byType: ordered };
}

function emptyTally(): Tally {
  return {
    rooms: 0,
    racks: 0,
    items: 0,
    drops: 0,
    byType: new Map(),
    cableFeet: 0,
    cableMeters: 0,
    dropsWithoutLength: 0,
    rackUnits: 0,
    rackUnitsUsed: 0,
  };
}

/** Everything in the given rooms, sub-rooms included; the rooms themselves count. */
export function summarizeRooms(
  rooms: readonly RoomTree[],
  inventory: readonly Item[] = [],
): TreeSummary {
  return finish(tally(rooms, inventory));
}

/** Everything under the given properties. */
export function summarizeProperties(
  properties: readonly PropertyTree[],
  inventory: readonly Item[] = [],
): TreeSummary {
  return summarizeRooms(
    properties.flatMap((property) => property.rooms),
    inventory,
  );
}

/** The cable fields alone: a tree summary has them, and so does the dashboard's overview. */
export type CableFigures = Pick<
  TreeSummary,
  'cableFeet' | 'cableMeters' | 'dropsWithoutLength' | 'drops'
>;

export interface CableTotal {
  /** Everything converted to feet and to meters. */
  readonly feet: number;
  readonly meters: number;
  /** The unit most of the cable was entered in, for the leading figure. */
  readonly primary: 'ft' | 'm';
}

export function cableTotal(summary: CableFigures): CableTotal {
  const feet = summary.cableFeet + summary.cableMeters * FEET_PER_METER;
  const meters = summary.cableMeters + summary.cableFeet / FEET_PER_METER;
  return {
    feet,
    meters,
    primary: summary.cableMeters > summary.cableFeet / FEET_PER_METER ? 'm' : 'ft',
  };
}

function round(value: number): string {
  return value >= WHOLE_FROM
    ? formatFigure(Math.round(value))
    : formatFigure(Math.round(value * ONE_DECIMAL) / ONE_DECIMAL);
}

/** The total in the unit most of it was entered in: "185 ft"; '' when no length is known. */
export function cableHeadline(summary: CableFigures): string {
  if (summary.cableFeet === 0 && summary.cableMeters === 0) {
    return '';
  }
  const total = cableTotal(summary);
  return total.primary === 'm' ? `${round(total.meters)} m` : `${round(total.feet)} ft`;
}

/**
 * The total as a figure and what qualifies it, for a tile that sets the two at
 * different sizes: "185 ft" beside "56.4 m, 3 runs without a length".
 */
export function cableFigure(summary: CableFigures): {
  readonly value: string;
  readonly note: string;
} {
  if (summary.cableFeet === 0 && summary.cableMeters === 0) {
    return { value: summary.drops === 0 ? 'None recorded' : 'No lengths recorded', note: '' };
  }
  const total = cableTotal(summary);
  const missing = summary.dropsWithoutLength;
  return {
    value: cableHeadline(summary),
    note: [
      total.primary === 'm' ? `${round(total.feet)} ft` : `${round(total.meters)} m`,
      missing === 0 ? '' : `${plural(missing, 'run', 'runs')} without a length`,
    ]
      .filter((part) => part !== '')
      .join(', '),
  };
}

/** "185 ft (56.4 m, 3 runs without a length)", or "None recorded". */
export function formatCable(summary: CableFigures): string {
  const { value, note } = cableFigure(summary);
  return note === '' ? value : `${value} (${note})`;
}

export interface TypeCount {
  readonly type: ItemType;
  readonly label: string;
  readonly count: number;
}

/** Item types present, most common first. */
export function typeCounts(summary: Pick<TreeSummary, 'byType'>): TypeCount[] {
  return [...summary.byType]
    .map(([type, count]) => ({ type, label: ITEM_TYPE_DEFINITIONS[type].label, count }))
    .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
