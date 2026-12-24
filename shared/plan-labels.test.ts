// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  layoutPlanLabels,
  type PlacedPlanLabel,
  type PlanLabelShape,
  type PlanLabelSizes,
  wrapPlanText,
} from './plan-labels.ts';

// The floor plan's words: sized in screen pixels by the page, placed here so a
// room's name, a marker's name, and a note never run into each other or off the
// plan.

const SIZES: PlanLabelSizes = { width: 1000, height: 600, fontSize: 20, markerRadius: 16, gap: 6 };
const CHAR = SIZES.fontSize * 0.6;

const room = (id: string, text: string, x0: number, y0: number, x1: number, y1: number) =>
  ({
    id,
    kind: 'room',
    text,
    points: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
  }) satisfies PlanLabelShape;
const marker = (id: string, text: string, x: number, y: number) =>
  ({ id, kind: 'marker', text, points: [{ x, y }] }) satisfies PlanLabelShape;

/** The box a placed label covers, by the same estimate the layout makes. */
function box(label: PlacedPlanLabel) {
  const width = Math.max(...label.lines.map((line) => line.length * CHAR));
  const left =
    label.anchor === 'start'
      ? label.x
      : label.anchor === 'end'
        ? label.x - width
        : label.x - width / 2;
  return {
    left,
    right: left + width,
    top: label.y - SIZES.fontSize * 0.8,
    bottom: label.y + (label.lines.length - 1) * label.lineHeight + SIZES.fontSize * 0.25,
  };
}

/** Where a placed label's words end on the right; 0 for none. */
function right(label: PlacedPlanLabel | null | undefined): number {
  return label === null || label === undefined ? 0 : box(label).right;
}

function apart(a: PlacedPlanLabel, b: PlacedPlanLabel): boolean {
  const [one, two] = [box(a), box(b)];
  return (
    one.right <= two.left || two.right <= one.left || one.bottom <= two.top || two.bottom <= one.top
  );
}

describe('layoutPlanLabels', () => {
  it('moves a room name off the device marker at its center and keeps the marker name clear of it', () => {
    // The access point sits right where the room's name would go.
    const placed = layoutPlanLabels(
      [room('r', 'Reception', 100, 100, 500, 400), marker('m', 'AP-RECEPTION', 300, 250)],
      SIZES,
    );
    const roomLabel = placed.get('r');
    const markerLabel = placed.get('m');
    // Both are written: there is room for the two of them.
    expect(roomLabel).not.toBeNull();
    expect(markerLabel).not.toBeNull();
    if (roomLabel === null || roomLabel === undefined || markerLabel == null) {
      return;
    }
    // Not at the center (where the marker is) …
    expect(roomLabel.y).not.toBe(250 + SIZES.fontSize * 0.35);
    // … still inside the room …
    expect(box(roomLabel).top).toBeGreaterThanOrEqual(100);
    expect(box(roomLabel).bottom).toBeLessThanOrEqual(400);
    // … and the two names do not overlap, nor does either cover the marker.
    expect(apart(roomLabel, markerLabel)).toBe(true);
    const ring = { x: 300, y: 250, r: SIZES.markerRadius };
    for (const label of [roomLabel, markerLabel]) {
      const covers = box(label);
      expect(
        covers.right <= ring.x - ring.r ||
          covers.left >= ring.x + ring.r ||
          covers.bottom <= ring.y - ring.r ||
          covers.top >= ring.y + ring.r,
      ).toBe(true);
    }
  });

  it('wraps a long note and keeps every line inside the plan, near the right edge too', () => {
    const text =
      'Ceiling tray runs above the corridor; conduit to the server room drops behind the door';
    const placed = layoutPlanLabels(
      [{ id: 'n', kind: 'note', text, points: [{ x: 900, y: 500 }] }],
      SIZES,
    );
    const note = placed.get('n');
    expect(note).not.toBeNull();
    expect(note).toBeDefined();
    if (note == null) {
      return;
    }
    // Written whole, over several lines.
    expect(note.lines.join(' ')).toBe(text);
    expect(note.lines.length).toBeGreaterThan(1);
    // Nothing runs off the right edge or the foot — the one line it used to be would.
    expect(text.length * CHAR + 900).toBeGreaterThan(SIZES.width);
    expect(box(note).right).toBeLessThanOrEqual(SIZES.width);
    expect(box(note).left).toBeGreaterThanOrEqual(0);
    expect(box(note).bottom).toBeLessThanOrEqual(SIZES.height);
  });

  it('puts a crowded marker name on another side, and leaves it off when every side is taken', () => {
    const shapes = [
      marker('a', 'SW-1', 500, 300),
      marker('b', 'SW-2', 500, 300),
      marker('c', 'SW-3', 500, 300),
      marker('d', 'SW-4', 500, 300),
      marker('e', 'SW-5', 500, 300),
    ];
    const placed = layoutPlanLabels(shapes, SIZES);
    const shown = ['a', 'b', 'c', 'd'].map((id) => placed.get(id));
    expect(shown.every((label) => label !== null && label !== undefined)).toBe(true);
    // Above, below, right, left: four different places.
    expect(new Set(shown.map((label) => `${String(label?.x)},${String(label?.y)}`)).size).toBe(4);
    // The fifth has nowhere clear left, so it gives way.
    expect(placed.get('e')).toBeNull();
  });

  it('sizes a name of capitals by its glyphs, and keeps two names a gap apart', () => {
    // Two workstations 110 units apart: by the even average their names fit
    // side by side above them (96 wide each, 14 apart), but capitals run
    // wider than that, so the second is written below its marker instead of
    // printing into the first, as "WS-FRONTMFP-FRONT" did on a phone.
    const placed = layoutPlanLabels(
      [marker('a', 'WS-FRONT', 300, 300), marker('b', 'WS-FRONT', 410, 300)],
      SIZES,
    );
    expect(placed.get('a')?.y).toBeLessThan(300);
    expect(placed.get('b')?.y).toBeGreaterThan(300);
    // Lower-case words are sized as they always were.
    const quiet = layoutPlanLabels(
      [marker('a', 'desk', 300, 300), marker('b', 'desk', 380, 300)],
      SIZES,
    );
    expect(quiet.get('a')?.y).toBe(quiet.get('b')?.y);
    // And two names never touch: one a hair closer than the gap gives way.
    const width = 4 * CHAR;
    const touching = layoutPlanLabels(
      [marker('a', 'desk', 300, 300), marker('b', 'desk', 300 + width + SIZES.gap / 2, 300)],
      SIZES,
    );
    expect(touching.get('b')?.y).not.toBe(touching.get('a')?.y);
  });

  // A device's name written across the wall from its device: "MFP-FRONT" over
  // its room's wall, "CAM-ENTRANCE" over the top of the room it was in.
  it('writes a marker’s name on its own side of a room’s outline and of a wall where it can', () => {
    const placed = layoutPlanLabels(
      [
        room('r', '', 100, 100, 500, 400),
        marker('p', 'MFP-FRONT', 480, 250),
        marker('c', 'CAM-ENTRANCE', 130, 125),
      ],
      SIZES,
    );
    // The printer against the right-hand wall: only its left side stays in the room.
    const printer = placed.get('p');
    if (printer === null || printer === undefined) {
      throw new Error('the printer’s name was left off');
    }
    expect(printer.anchor).toBe('end');
    expect(box(printer).right).toBeLessThanOrEqual(500);
    // The camera in the top-left corner: written inside the room, not over its top.
    const camera = placed.get('c');
    if (camera === null || camera === undefined) {
      throw new Error('the camera’s name was left off');
    }
    expect(box(camera).top).toBeGreaterThanOrEqual(100);
    expect(box(camera).left).toBeGreaterThanOrEqual(100);
    // A wall counts as an outline does.
    const wall = {
      id: 'w',
      kind: 'wall',
      text: '',
      points: [
        { x: 600, y: 0 },
        { x: 600, y: 600 },
      ],
    } satisfies PlanLabelShape;
    const walled = layoutPlanLabels([wall, marker('m', 'AP-1', 590, 300)], SIZES);
    expect(walled.get('m')?.anchor).toBe('end');
    // Without the wall the name goes above its marker, as it always has.
    expect(layoutPlanLabels([marker('m', 'AP-1', 590, 300)], SIZES).get('m')?.anchor).toBe(
      'middle',
    );
  });

  it('keeps a device’s name and lets a crowded room’s give way', () => {
    // A closet barely bigger than the switch marker in it: the switch's name
    // goes above or below the marker, clear of the closet's outline rather
    // than sitting on it, and the room has no clear place for its own.
    const placed = layoutPlanLabels(
      [room('r', 'Telecom closet', 470, 285, 530, 315), marker('m', 'SW-1', 500, 300)],
      SIZES,
    );
    const name = placed.get('m');
    expect(name).not.toBeNull();
    const top = (name?.y ?? 0) - SIZES.fontSize * 0.8;
    const bottom = (name?.y ?? 0) + SIZES.fontSize * 0.25;
    expect(bottom < 285 || top > 315).toBe(true);
    expect(placed.get('r')).toBeNull();
  });

  it('writes a device’s name off the wall beside it and the runs into it, where it has a place', () => {
    // A camera just inside a room's top wall: above it, its name would sit on
    // the wall; below is clear, so it goes there.
    const walled = layoutPlanLabels(
      [room('r', 'Lobby', 300, 270, 700, 500), marker('m', 'CAM-1', 500, 300)],
      SIZES,
    );
    const name = walled.get('m');
    expect((name?.y ?? 0) - SIZES.fontSize * 0.8).toBeGreaterThan(300);
    // Without the room, above is the first place, as before.
    expect(layoutPlanLabels([marker('m', 'CAM-1', 500, 300)], SIZES).get('m')?.y).toBeLessThan(300);
    // A run drawn from the camera straight down takes away the place below
    // too: the name goes beside the marker, clear of both.
    const run = { from: { x: 500, y: 300 }, to: { x: 500, y: 560 } };
    const beside = layoutPlanLabels(
      [room('r', 'Lobby', 300, 270, 700, 500), marker('m', 'CAM-1', 500, 300)],
      SIZES,
      [run],
    ).get('m');
    expect(beside?.anchor).not.toBe('middle');
  });

  it('lets words at the plan’s edge run into the margin the page draws round it', () => {
    // A note pinned near the right-hand edge: kept a gap inside the plan it
    // is pushed left; with a margin round the plan it runs on into it, and
    // still ends a gap inside the margin's own edge.
    const note = {
      id: 'n',
      kind: 'note',
      text: 'Conduit to the lot pole',
      points: [{ x: 960, y: 300 }],
    } satisfies PlanLabelShape;
    const kept = layoutPlanLabels([note], SIZES).get('n');
    const bled = layoutPlanLabels([note], { ...SIZES, bleed: 24 }).get('n');
    expect(right(kept)).toBeLessThanOrEqual(SIZES.width - SIZES.gap);
    expect(right(bled)).toBeGreaterThan(SIZES.width);
    expect(right(bled)).toBeLessThanOrEqual(SIZES.width + 24 - SIZES.gap);
  });

  it('names a room in its own smaller size, which finds a place a device-sized name did not', () => {
    // The clinic's operatories on a phone: 1600 units drawn 400px wide, a
    // device across the middle of each room and an access point above.
    const phone = { width: 1600, height: 1200, fontSize: 48, markerRadius: 44, gap: 16 };
    const shapes = [
      room('o1', 'Operatory 1', 560, 80, 860, 420),
      room('o2', 'Operatory 2', 860, 80, 1160, 420),
      marker('ap', 'AP-OPERATORIES', 1010, 150),
      marker('w1', 'WS-OP1', 710, 300),
      marker('w2', 'WS-OP2', 1010, 300),
    ];
    expect(layoutPlanLabels(shapes, phone).get('o2')).toBeNull();
    const smaller = layoutPlanLabels(shapes, { ...phone, roomFontSize: 40 });
    expect(smaller.get('o1')).not.toBeNull();
    expect(smaller.get('o2')).not.toBeNull();
  });

  it('writes nothing for a shape with no words', () => {
    const placed = layoutPlanLabels([marker('m', '', 10, 10)], SIZES);
    expect(placed.has('m')).toBe(false);
  });
});

describe('wrapPlanText', () => {
  it('breaks at spaces within the limit and cuts a word longer than a line', () => {
    expect(wrapPlanText('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(wrapPlanText('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrapPlanText('short', 40)).toEqual(['short']);
  });
});
