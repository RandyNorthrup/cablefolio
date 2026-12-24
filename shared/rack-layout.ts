// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { RACK_SCALE_DENSE_ROWS, RACK_SCALE_TALL_STEP } from './constants.ts';
import { isContainer } from './item-types.ts';
import { itemOnFace } from './rack-svg.ts';
import type { Item } from './schemas/item.ts';
import type { RackNumbering } from './schemas/rack.ts';

// The rack as an elevation. Mounted items take rack units from the top
// down in their order; a shelf or drawer carries the items placed inside
// it without those taking units of their own. A height that was never set
// is drawn as 1U and counted so the page can say so.
//
// The rack has two faces, and each fills from the top in that one order: a
// shallow device takes the next free units on its own face, so a front device
// and a rear device may share a unit, while a full-depth device occupies the
// same units on both faces and so goes below whatever either face already
// holds. Every reader — the elevation's two faces, the item page, labels, the
// report — takes positions from this one layout, so a full-depth device reads
// the same U numbers front and back.
//
// The ordered list is the whole data model: a U number is read off that order
// rather than stored. Units are counted from the bottom the way a rack is
// labeled, so the top row is `rows` and an item of height 2 at the top of a 42U
// rack occupies U42–41. A rack whose height was never set has no true U
// numbers; its rows are still numbered from the top so the positions can be
// talked about, and the elevation's caption says so.
//
// What is shown can count from the other end: a rack labeled from the top shows
// its top unit as U1. That is a reflection of the stored numbers over the
// rack's rows and nothing more — `shownUnit` maps a stored unit to what is
// printed, `storedUnit` maps a number someone typed back — so a position, a
// reservation, and the order stay stored the one way.

/** The units one mounted item occupies, highest first. */
export interface RackPosition {
  /** Highest unit the item occupies, counted from the bottom of the rack. */
  readonly topUnit: number;
  /** Lowest unit it occupies; the same as `topUnit` for a 1U item. */
  readonly bottomUnit: number;
}

export interface RackSlot {
  readonly item: Item;
  /** 1-based row from the top of the rack. */
  readonly top: number;
  readonly units: number;
  /** What a shelf or drawer holds. */
  readonly contents: readonly Item[];
  /** The U numbers this block covers. */
  readonly position: RackPosition;
}

export interface RackLayout {
  /** Rows to draw: the rack's height, or what the contents need when taller or unknown. */
  readonly rows: number;
  readonly slots: readonly RackSlot[];
  /**
   * Units from the top that hold something on either face: the mounted
   * items' units, less what a front and a rear device share.
   */
  readonly used: number;
  /** Units left below everything mounted; 0 once the rack is full or over. */
  readonly free: number;
  /** Units beyond the rack's height, when the height is known. */
  readonly overflow: number;
  /** Mounted items whose height was never set. */
  readonly unsized: number;
}

/** One row of the scale drawn beside the elevation. */
export interface RackScaleMark {
  readonly unit: number;
  /** The number as printed, or '' on a tall rack's unlabeled rows. */
  readonly label: string;
}

const DEFAULT_UNITS = 1;

/** How a rack's shown U numbers count: from which end, over how many rows. */
export interface UnitNumbering {
  readonly from: RackNumbering;
  /** The rows the numbers run over: the drawn rack's height. */
  readonly rows: number;
}

/** The number printed for a unit counted from the bottom; the same unit when counted from the bottom. */
export function shownUnit(unit: number, numbering: UnitNumbering | null = null): number {
  return numbering?.from === 'top' ? numbering.rows - unit + 1 : unit;
}

/**
 * The unit, counted from the bottom as it is stored, that a printed number
 * names. Counting from the other end is a reflection, so this is the same
 * mapping as `shownUnit`; it is its own name so a caller says which way it goes.
 */
export function storedUnit(shown: number, numbering: UnitNumbering | null = null): number {
  return shownUnit(shown, numbering);
}

/**
 * A stored range (lowest unit `startUnit` to highest `endUnit`, from the
 * bottom) as it is shown: `first` is the number printed at its top, `last`
 * the one at its bottom.
 */
export function shownRange(
  range: { readonly startUnit: number; readonly endUnit: number },
  numbering: UnitNumbering | null = null,
): { readonly first: number; readonly last: number } {
  return {
    first: shownUnit(range.endUnit, numbering),
    last: shownUnit(range.startUnit, numbering),
  };
}

/** The stored range two printed numbers name, whichever order they were typed in. */
export function storedRange(
  a: number,
  b: number,
  numbering: UnitNumbering | null = null,
): { readonly startUnit: number; readonly endUnit: number } {
  const one = storedUnit(a, numbering);
  const two = storedUnit(b, numbering);
  return { startUnit: Math.min(one, two), endUnit: Math.max(one, two) };
}

export function itemUnits(item: Item): number {
  return item.units ?? DEFAULT_UNITS;
}

/** Items that can be put inside a shelf or drawer: anything but another holder. */
export function fitsInside(item: Item): boolean {
  return !isContainer(item.type);
}

/**
 * The whole-U numbers a block covers, so the U scale still reads whole units
 * even when heights step by half a unit. `top` is the block's 1-based offset
 * from the top of the rack and `height` its size, both in rack units (multiples
 * of a half). The block is mapped to the half-unit rows it occupies, then each
 * of those to the whole U it belongs to, counted from the bottom the way a rack
 * is labeled. A 0.5U block flush with the top reads U<rows>; a 1.5U block from
 * the top reads U<rows>–<rows-1>.
 */
function positionOf(rows: number, top: number, height: number): RackPosition {
  const firstHalf = Math.round((top - 1) * 2);
  const lastHalf = firstHalf + Math.round(height * 2) - 1;
  return {
    topUnit: rows - Math.floor(firstHalf / 2),
    bottomUnit: rows - Math.floor(lastHalf / 2),
  };
}

/**
 * A block's place in the half-unit grid the elevation draws: the 1-based
 * half-unit row it starts on and how many half-unit rows it spans, from its top
 * offset and height in rack units. The device blocks (heights in half-U steps)
 * and the whole-unit reservation bands share one grid of two rows per rack
 * unit, so both are placed through this.
 */
export function halfUnitRows(
  top: number,
  units: number,
): { readonly row: number; readonly span: number } {
  return { row: Math.round((top - 1) * 2) + 1, span: Math.round(units * 2) };
}

export function rackLayout(units: number | null, items: readonly Item[]): RackLayout {
  const mounted = items.filter((item) => item.parentItemId === null);
  // The units each face has filled from the top so far.
  let front = 0;
  let back = 0;
  const stacked = mounted.map((item) => {
    const height = itemUnits(item);
    // A full-depth device needs both faces clear, so it starts below the
    // deeper of the two; a shallow one starts where its own face left off.
    const start = item.fullDepth ? Math.max(front, back) : item.face === 'back' ? back : front;
    if (itemOnFace(item, 'front')) {
      front = start + height;
    }
    if (itemOnFace(item, 'back')) {
      back = start + height;
    }
    return {
      item,
      top: start + 1,
      units: height,
      contents: items.filter((entry) => entry.parentItemId === item.id),
    };
  });
  const used = Math.max(front, back);
  // The drawn rack is a whole number of U (the scale reads whole units), tall
  // enough to hold everything: the rack's own height, or the units in use
  // rounded up when a half-U block pushes past a whole unit, at least one row.
  const rows = Math.max(units ?? 0, Math.ceil(used), DEFAULT_UNITS);
  return {
    rows,
    slots: stacked.map((slot): RackSlot => ({
      ...slot,
      position: positionOf(rows, slot.top, slot.units),
    })),
    used,
    // Free space is what the rack's own height leaves; unknown height, or a
    // rack already full or over, leaves nothing to promise.
    free: units === null ? 0 : Math.max(0, units - used),
    overflow: units === null ? 0 : Math.max(0, used - units),
    unsized: mounted.filter((item) => item.units === null).length,
  };
}

/**
 * A run of printed unit numbers, the one way every U range in the app is
 * written: "U42–41" across two units or more, "U42" for one, the number at the
 * top of the run first. The "U" is said once, as a page range says "pp." once,
 * so the range stays short where room is tightest: a 1U block's line on a
 * phone, a printed label, the report's drawing. A device's place and a
 * reservation used to be written two ways ("U33–32", "U19–U18").
 */
export function unitRangeLabel(first: number, last: number): string {
  return first === last ? `U${String(first)}` : `U${String(first)}–${String(last)}`;
}

/**
 * "U42–41" across two units or more, "U42" for one, top of the block first;
 * "U1–2" for the same block on a rack numbered from the top.
 */
export function rackPositionLabel(
  position: RackPosition,
  numbering: UnitNumbering | null = null,
): string {
  return unitRangeLabel(
    shownUnit(position.topUnit, numbering),
    shownUnit(position.bottomUnit, numbering),
  );
}

/** The numbering a drawn rack shows its units in: its own choice, over the rows drawn. */
export function layoutNumbering(layout: RackLayout, from: RackNumbering): UnitNumbering {
  return { from, rows: layout.rows };
}

/**
 * Where an item sits in the rack: its own block, or the block of the shelf
 * or drawer holding it, since what a holder carries takes no unit of its
 * own. Null for an item this rack does not hold.
 */
export function positionInRack(layout: RackLayout, itemId: string): RackPosition | null {
  const slot = layout.slots.find(
    (entry) => entry.item.id === itemId || entry.contents.some((held) => held.id === itemId),
  );
  return slot?.position ?? null;
}

/**
 * The scale beside an elevation, top row first: every unit on a rack short
 * enough to read, every second one on a taller rack. Every row is returned
 * either way, so the scale keeps step with the blocks beside it. The numbers
 * printed count from the rack's chosen end; `unit` stays the stored one, so a
 * mark still keys the same row.
 */
export function rackScale(rows: number, from: RackNumbering = 'bottom'): RackScaleMark[] {
  const step = rows > RACK_SCALE_DENSE_ROWS ? RACK_SCALE_TALL_STEP : 1;
  return Array.from({ length: rows }, (_unused, at) => {
    const unit = rows - at;
    const shown = shownUnit(unit, { from, rows });
    return { unit, label: at === 0 || shown % step === 0 ? String(shown) : '' };
  });
}
