// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { boundingBox, type PlanPoint, polygonCentroid } from './plan-geometry.ts';
import { CHAR_WIDTH_EM, glyphEms } from './text-width.ts';
import type { PlanShapeKind } from './schemas/plan-floor.ts';

// Where each label on a floor plan is written. The plan is drawn in its own
// unit space and scaled to whatever width the page gives it, so the words used
// to grow and shrink with it: a phone's plan was unreadable and a 3440px
// monitor's had 30px names, and a room's name sat on top of the device marker
// at its center. The caller now sizes the words in screen pixels (handing their
// size here in plan units for the current scale), and this module decides where
// each one goes so that no two collide:
//
//   1. a note is wrapped and kept inside the plan, never cut off at an edge;
//   2. a markup's words (arrow, freehand line, revision cloud) are placed
//      next, and are always shown;
//   3. a device marker's name goes above, below, right, or left of its
//      marker, whichever is clear — and is left off when none is (the marker
//      still names itself to a screen reader and on hover);
//   4. a room's name goes at its center, or the nearest place inside the room
//      clear of the markers and of what is already written — and is left off
//      when there is none, the room still drawn by its outline: on a crowded
//      plan the device names are what a technician is looking for;
//   5. a wall's length goes above the wall, or below it, or not at all.
//
// A label left off is the "lesser" one giving way to what is already there.
//
// Each label also takes, where it has one, a place that no line runs through —
// a wall, a room's outline, a run or a link drawn between two markers — before
// one that a line crosses. Placed clear of other words alone, a device's name
// sat on the wall beside it or across the run lines into a patch panel; the
// canvas still draws every word over the lines on a halo, for the places where
// no clear one exists.
//
// Widths are estimated glyph by glyph (`shared/text-width.ts`), since the
// layout runs before anything is drawn and must give the same answer on the
// server (the report) as in the page.

/** One shape as far as its words are concerned. */
export interface PlanLabelShape {
  readonly id: string;
  readonly kind: PlanShapeKind;
  readonly points: readonly PlanPoint[];
  /** The words to write; '' writes nothing. */
  readonly text: string;
}

/** The sizes, all in plan units at the scale the plan is drawn. */
export interface PlanLabelSizes {
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
  /** A marker's radius: every marker is an obstacle no label may cover. */
  readonly markerRadius: number;
  /** The space between a label and what it labels. */
  readonly gap: number;
  /**
   * How far a label may run past the plan's edge, into a margin the page draws
   * round it; absent, every word is kept a gap inside the plan, as the report
   * draws it.
   */
  readonly bleed?: number;
  /**
   * A room's name, smaller than a device's: on a phone a room's name at the
   * devices' size had no clear place in any small room and was left off, and on
   * a desktop "Reception" under a device's name read as that device's second
   * line. Absent, rooms are named at `fontSize`.
   */
  readonly roomFontSize?: number;
}

/** A straight line drawn on the plan that a label would rather not sit across. */
interface PlanLabelLine {
  readonly from: PlanPoint;
  readonly to: PlanPoint;
}

export type PlanTextAnchor = 'start' | 'middle' | 'end';

/** Where one label is written: the first line's baseline, and its lines top to bottom. */
export interface PlacedPlanLabel {
  readonly x: number;
  readonly y: number;
  readonly anchor: PlanTextAnchor;
  readonly lines: readonly string[];
  /** The distance from one baseline to the next, for a wrapped note. */
  readonly lineHeight: number;
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** How far a line's ink rises above its baseline, and drops below it. */
const ASCENT_EM = 0.8;
const DESCENT_EM = 0.25;
/** Text centered on a point sits this far below it, so its middle is on the point. */
const MIDDLE_EM = 0.35;
const LINE_HEIGHT_EM = 1.25;
/** A note's lines never run longer than this, however wide the plan. */
const NOTE_MAX_CHARS = 36;
/**
 * A note wraps to the room right of its point down to this many characters a
 * line; with less room than that it keeps full lines and moves left instead.
 */
const NOTE_MIN_CHARS = 16;
/**
 * How many steps a room's name may move from its center to find a clear place,
 * each half a line (a whole line at a time stepped over the one clear band in a
 * small room on a phone).
 */
const ROOM_STEPS = 8;
const ROOM_STEP_LINES = 0.5;
/**
 * How far along from its marker a name at one of the marker's corners starts,
 * in marker radii: past the ring's own corner, so the words clear the ring.
 */
const CORNER_REACH = 0.7;

/**
 * How wide a line of text runs: by its glyphs (`glyphEms`), and never less than
 * the even average every label was sized by before, so prose keeps erring wide
 * and only a name of capitals and wide letters grows.
 */
function textWidth(text: string, fontSize: number): number {
  const ems = glyphEms(text);
  return Math.max(ems, text.length * CHAR_WIDTH_EM) * fontSize;
}

/** The box a block of lines takes, written from (x, y) with the given anchor. */
function boxOf(
  x: number,
  y: number,
  anchor: PlanTextAnchor,
  lines: readonly string[],
  sizes: PlanLabelSizes,
): Box {
  const width = Math.max(0, ...lines.map((line) => textWidth(line, sizes.fontSize)));
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
  const lineHeight = sizes.fontSize * LINE_HEIGHT_EM;
  return {
    left,
    top: y - sizes.fontSize * ASCENT_EM,
    right: left + width,
    bottom: y + (lines.length - 1) * lineHeight + sizes.fontSize * DESCENT_EM,
  };
}

/** A box grown by `gap` on every side. */
function spaced(box: Box, gap: number): Box {
  return {
    left: box.left - gap,
    top: box.top - gap,
    right: box.right + gap,
    bottom: box.bottom + gap,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Whether a straight line passes through a box (Liang-Barsky clipping). */
function crosses(box: Box, line: PlanLabelLine): boolean {
  const dx = line.to.x - line.from.x;
  const dy = line.to.y - line.from.y;
  const sides: readonly (readonly [number, number])[] = [
    [-dx, line.from.x - box.left],
    [dx, box.right - line.from.x],
    [-dy, line.from.y - box.top],
    [dy, box.bottom - line.from.y],
  ];
  let enter = 0;
  let leave = 1;
  for (const [step, room] of sides) {
    if (step === 0) {
      if (room < 0) {
        return false;
      }
      continue;
    }
    const at = room / step;
    if (step < 0) {
      enter = Math.max(enter, at);
    } else {
      leave = Math.min(leave, at);
    }
    if (enter > leave) {
      return false;
    }
  }
  return true;
}

/** The box from a marker's center to the far side of its name: what an outline must not cross. */
function spanOf(point: PlanPoint, box: Box): Box {
  return {
    left: Math.min(box.left, point.x),
    top: Math.min(box.top, point.y),
    right: Math.max(box.right, point.x),
    bottom: Math.max(box.bottom, point.y),
  };
}

/** The lines a plan's own shapes draw: each room's outline, closed, and each wall. */
function shapeLines(shapes: readonly PlanLabelShape[]): PlanLabelLine[] {
  return shapes.flatMap((shape) => {
    if (shape.kind !== 'room' && shape.kind !== 'wall') {
      return [];
    }
    const corners =
      shape.kind === 'room' ? [...shape.points, ...shape.points.slice(0, 1)] : shape.points;
    return corners.slice(1).map((to, at) => ({ from: corners[at] ?? to, to }));
  });
}

/**
 * The same block moved the least distance that brings it wholly inside the
 * plan, a gap in from its edges; a block wider or taller than that room is
 * kept to its left or top edge.
 */
function keptInside(
  label: PlacedPlanLabel,
  sizes: PlanLabelSizes,
): { readonly label: PlacedPlanLabel; readonly box: Box } {
  const box = boxOf(label.x, label.y, label.anchor, label.lines, sizes);
  // A gap in from every edge, so no word sits on the frame's border; less
  // where the page leaves a margin round the plan for words to run into.
  const inset = sizes.gap - (sizes.bleed ?? 0);
  const dx =
    box.left < inset
      ? inset - box.left
      : box.right > sizes.width - inset
        ? Math.max(sizes.width - inset - box.right, inset - box.left)
        : 0;
  const dy =
    box.top < inset
      ? inset - box.top
      : box.bottom > sizes.height - inset
        ? Math.max(sizes.height - inset - box.bottom, inset - box.top)
        : 0;
  const moved = { ...label, x: label.x + dx, y: label.y + dy };
  return { label: moved, box: boxOf(moved.x, moved.y, moved.anchor, moved.lines, sizes) };
}

/**
 * A note's words broken into lines no longer than the plan leaves room for
 * (and never longer than `NOTE_MAX_CHARS`), at spaces where there are any; a
 * single word longer than a line is cut across lines rather than run off.
 */
export function wrapPlanText(text: string, maxChars: number): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/u).filter((part) => part !== '')) {
    let rest = word;
    while (rest.length > limit) {
      if (line !== '') {
        lines.push(line);
        line = '';
      }
      lines.push(rest.slice(0, limit));
      rest = rest.slice(limit);
    }
    const joined = line === '' ? rest : `${line} ${rest}`;
    if (joined.length > limit) {
      lines.push(line);
      line = rest;
    } else {
      line = joined;
    }
  }
  if (line !== '') {
    lines.push(line);
  }
  return lines;
}

/**
 * Where every shape's words go, by shape id; null for a label left off, absent
 * for none. `lines` are the plan's runs and links, drawn between its markers,
 * which a label keeps off where it can as it keeps off the walls and outlines.
 */
export function layoutPlanLabels(
  shapes: readonly PlanLabelShape[],
  sizes: PlanLabelSizes,
  lines: readonly PlanLabelLine[] = [],
): Map<string, PlacedPlanLabel | null> {
  const placed = new Map<string, PlacedPlanLabel | null>();
  const outlines = shapeLines(shapes);
  const drawn = [...outlines, ...lines];
  const taken: Box[] = shapes
    .filter((shape) => shape.kind === 'marker')
    .flatMap((shape) => {
      const point = shape.points[0];
      return point === undefined
        ? []
        : [
            {
              left: point.x - sizes.markerRadius,
              top: point.y - sizes.markerRadius,
              right: point.x + sizes.markerRadius,
              bottom: point.y + sizes.markerRadius,
            },
          ];
    });
  const lineHeight = sizes.fontSize * LINE_HEIGHT_EM;
  const single = (x: number, y: number, anchor: PlanTextAnchor, text: string): PlacedPlanLabel => ({
    x,
    y,
    anchor,
    lines: [text],
    lineHeight,
  });
  /**
   * Take the first candidate that, kept inside the plan, covers nothing already
   * there and lies across no line; else the first that covers nothing; else the
   * fallback (the first candidate, or nothing). A label written is kept a gap
   * clear of the next, so two names side by side never touch — with their halos
   * they read as one word.
   */
  const settle = (
    shape: PlanLabelShape,
    candidates: readonly PlacedPlanLabel[],
    fallback: 'first' | 'none',
    own: PlanLabelSizes = sizes,
    from?: PlanPoint,
  ): void => {
    const write = (inside: { readonly label: PlacedPlanLabel; readonly box: Box }): void => {
      placed.set(shape.id, inside.label);
      taken.push(spaced(inside.box, sizes.gap));
    };
    const kept = candidates.map((candidate) => keptInside(candidate, own));
    const free = kept.filter((inside) => !taken.some((box) => overlaps(box, inside.box)));
    const clearOf = (inside: { readonly box: Box }): boolean => {
      const air = spaced(inside.box, sizes.gap / 2);
      return !drawn.some((line) => crosses(air, line));
    };
    // A marker's name stays on the marker's own side of every outline and
    // wall where it can: an outline running between the two parts them, and
    // a name past the wall reads as the next room's. That matters more than
    // keeping clear of a run line, which the name's halo already breaks.
    const together =
      from === undefined
        ? free
        : free.filter(
            (inside) => !outlines.some((line) => crosses(spanOf(from, inside.box), line)),
          );
    const chosen =
      together.find((inside) => clearOf(inside)) ??
      together[0] ??
      free.find((inside) => clearOf(inside)) ??
      free[0];
    if (chosen !== undefined) {
      write(chosen);
      return;
    }
    const first = candidates[0];
    if (fallback === 'first' && first !== undefined) {
      write(keptInside(first, own));
    } else {
      placed.set(shape.id, null);
    }
  };

  const ofKind = (kinds: readonly PlanShapeKind[]): PlanLabelShape[] =>
    shapes.filter((shape) => kinds.includes(shape.kind) && shape.text !== '');

  // 1. Notes: wrapped to the room the plan leaves right of the note's point
  // (moved left when that is too little), and always written.
  for (const shape of ofKind(['note'])) {
    const point = shape.points[0] ?? { x: 0, y: 0 };
    const charWidth = sizes.fontSize * CHAR_WIDTH_EM;
    const room = Math.floor((sizes.width - point.x - sizes.gap) / charWidth);
    const widest = Math.max(1, Math.floor((sizes.width - 2 * sizes.gap) / charWidth));
    const limit = Math.min(NOTE_MAX_CHARS, widest, room >= NOTE_MIN_CHARS ? room : NOTE_MAX_CHARS);
    const lines = wrapPlanText(shape.text, limit);
    settle(shape, [{ x: point.x, y: point.y, anchor: 'start', lines, lineHeight }], 'first');
  }

  // 2. Markup words: at the tip of a line or an arrow, across a cloud.
  for (const shape of ofKind(['line', 'arrow', 'cloud'])) {
    if (shape.kind === 'cloud') {
      settle(shape, roomCandidates(shape, sizes, single), 'first');
    } else {
      const tip = shape.points.at(-1) ?? { x: 0, y: 0 };
      settle(
        shape,
        [
          single(tip.x, tip.y - sizes.gap, 'start', shape.text),
          single(tip.x, tip.y + sizes.gap + sizes.fontSize * ASCENT_EM, 'start', shape.text),
          single(tip.x, tip.y - sizes.gap, 'end', shape.text),
        ],
        'first',
      );
    }
  }

  // 3. Device markers: beside the marker — above, below, right, left, then
  // at its four corners — or left off.
  for (const shape of ofKind(['marker'])) {
    const point = shape.points[0] ?? { x: 0, y: 0 };
    const reach = sizes.markerRadius + sizes.gap;
    const middle = point.y + sizes.fontSize * MIDDLE_EM;
    const above = point.y - reach;
    const below = point.y + reach + sizes.fontSize * ASCENT_EM;
    const aside = sizes.markerRadius * CORNER_REACH;
    settle(
      shape,
      [
        single(point.x, above, 'middle', shape.text),
        single(point.x, below, 'middle', shape.text),
        single(point.x + reach, middle, 'start', shape.text),
        single(point.x - reach, middle, 'end', shape.text),
        single(point.x + aside, above, 'start', shape.text),
        single(point.x - aside, above, 'end', shape.text),
        single(point.x + aside, below, 'start', shape.text),
        single(point.x - aside, below, 'end', shape.text),
      ],
      'none',
      sizes,
      point,
    );
  }

  // 4. Rooms: the center, or the nearest clear place inside the room, or left off.
  const roomSizes = { ...sizes, fontSize: sizes.roomFontSize ?? sizes.fontSize };
  for (const shape of ofKind(['room'])) {
    settle(shape, roomCandidates(shape, roomSizes, single), 'none', roomSizes);
  }

  // 5. Wall lengths: above the wall or below it, or left off.
  for (const shape of ofKind(['wall'])) {
    const box = boundingBox(shape.points);
    const centre = (box.minX + box.maxX) / 2;
    settle(
      shape,
      [
        single(centre, box.minY - sizes.gap, 'middle', shape.text),
        single(centre, box.maxY + sizes.gap + sizes.fontSize * ASCENT_EM, 'middle', shape.text),
      ],
      'none',
    );
  }
  return placed;
}

/**
 * A room's (or a cloud's) places to write its name, nearest first: its
 * center, then a line at a time below and above it, as far as the room
 * reaches, then its top-left and bottom-left corners inside the outline.
 */
function roomCandidates(
  shape: PlanLabelShape,
  sizes: PlanLabelSizes,
  single: (x: number, y: number, anchor: PlanTextAnchor, text: string) => PlacedPlanLabel,
): PlacedPlanLabel[] {
  const centre = polygonCentroid(shape.points);
  const box = boundingBox(shape.points);
  const baseline = centre.y + sizes.fontSize * MIDDLE_EM;
  const step = sizes.fontSize * LINE_HEIGHT_EM * ROOM_STEP_LINES;
  const lines = [baseline];
  for (let at = 1; at <= ROOM_STEPS; at += 1) {
    for (const y of [baseline + at * step, baseline - at * step]) {
      if (y - sizes.fontSize * ASCENT_EM >= box.minY && y <= box.maxY) {
        lines.push(y);
      }
    }
  }
  const out = lines.map((y) => single(centre.x, y, 'middle', shape.text));
  // Then against the room's left and right walls on the same lines: a small
  // room whose middle column its devices fill still has room for its name at
  // one side.
  const sides = lines.flatMap((y) => [
    single(box.minX + sizes.gap, y, 'start', shape.text),
    single(box.maxX - sizes.gap, y, 'end', shape.text),
  ]);
  out.push(
    single(
      box.minX + sizes.gap,
      box.minY + sizes.gap + sizes.fontSize * ASCENT_EM,
      'start',
      shape.text,
    ),
    single(
      box.minX + sizes.gap,
      box.maxY - sizes.gap - sizes.fontSize * DESCENT_EM,
      'start',
      shape.text,
    ),
    ...sides,
  );
  return out;
}
