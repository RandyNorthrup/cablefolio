// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ICON_PATHS, PLAN_MARKER_ICONS } from '../../shared/icons.ts';
import { itemFixture } from '../../shared/test-fixtures.ts';
import { floorPlanSvg, rackElevationSvg } from './drawings.ts';
import type { Floor, PlanShape } from '../../shared/schemas/plan-floor.ts';

const AT = '2026-09-07T00:00:00.000Z';

function floorFixture(overrides: Partial<Floor> = {}): Floor {
  return {
    id: 'floor-1',
    propertyId: 'prop-1',
    name: 'Ground',
    kind: 'floor',
    level: 0,
    sortOrder: 0,
    underlayAttachmentId: null,
    width: 1600,
    height: 1200,
    scale: null,
    alignment: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function shapeFixture(overrides: Partial<PlanShape> = {}): PlanShape {
  return {
    id: 'shape-1',
    floorId: 'floor-1',
    kind: 'room',
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 300 },
      { x: 0, y: 300 },
    ],
    nodeType: null,
    nodeId: null,
    markerKind: null,
    checklistItemId: null,
    checklistItemText: '',
    fov: null,
    label: '',
    z: 0,
    nodeName: '',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/** The ink of one line of 23-unit words written at baseline `y`: a little above, a little below. */
function ink(y: number): { readonly top: number; readonly bottom: number } {
  return { top: y - 20, bottom: y + 6 };
}

/** The numbers a pattern captured, or a failure when it matched nothing. */
function numbersOf(match: RegExpExecArray | null): number[] {
  if (match === null) {
    throw new Error('the drawing has no such element');
  }
  return match.slice(1).map(Number);
}

/** The key's entries in the order drawn: where each one's words start, and the words. */
function keyWords(svg: string): { readonly x: number; readonly text: string }[] {
  return [
    ...svg.matchAll(
      /<text x="([\d.]+)" y="[\d.]+" font-size="(\d+)" fill="[^"]+">([^<]+)<\/text>/gu,
    ),
  ]
    .filter((match) =>
      ['Room', 'Wall', 'Access point', 'Camera', 'Device'].includes(match[3] ?? ''),
    )
    .map((match) => ({ x: Number(match[1]), text: match[3] ?? '' }));
}

/** How far down the plan itself is drawn: the height of the key band above it. */
function planShift(svg: string): number {
  return Number(/<g transform="translate\(0 ([\d.]+)\)">/u.exec(svg)?.[1] ?? Number.NaN);
}

// The rack elevation the report prints: a front view built from the shared
// rack-layout geometry, so a block's label matches the U number the item table
// names.

describe('rackElevationSvg', () => {
  const switchItem = itemFixture('sw', 'switch', { name: 'Core switch', units: 1 });
  const server = itemFixture('srv', 'server_nas', { name: 'NAS', units: 2 });

  // At 20 units a U, a 1U device's name pressed on the rack line above it and
  // its port strip on the line below; the U number at the left sat lower than
  // the name it numbered.
  it('gives a 1U device’s name a band of its own and its face room above the next line', () => {
    const svg = rackElevationSvg('Rack 1', 12, [switchItem]);
    const block =
      /<g><rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"[^>]*\/><text x="[\d.]+" y="([\d.]+)"[^>]*font-size="([\d.]+)"/u.exec(
        svg,
      );
    const [top = Number.NaN, height = Number.NaN, baseline = Number.NaN, size = Number.NaN] =
      numbersOf(block);
    // The name's capitals (about 0.8 of its size) start clear of the top edge.
    expect(baseline - size * 0.8 - top).toBeGreaterThanOrEqual(3);
    // The face is drawn under the name and stops short of the bottom edge.
    const face = /<svg x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/u.exec(svg);
    const [faceTop = Number.NaN, faceHeight = Number.NaN] = numbersOf(face);
    expect(faceTop).toBeGreaterThan(baseline);
    expect(faceHeight).toBeGreaterThan(0);
    expect(top + height - (faceTop + faceHeight)).toBeGreaterThanOrEqual(3);
    // The U number at the left is written on the name's line.
    expect(svg).toMatch(
      new RegExp(
        String.raw`<text x="[\d.]+" y="${String(baseline)}" text-anchor="end"[^>]*>12</text>`,
        'u',
      ),
    );
  });

  it('draws a block per mounted item, its U label, and a used-space caption', () => {
    const svg = rackElevationSvg('Rack 1', 12, [switchItem, server]);
    expect(svg).toContain('<svg');
    expect(svg).toContain('aria-label="Rack elevation: Rack 1"');
    expect(svg).toContain('Core switch');
    expect(svg).toContain('NAS');
    // Top item is U12, the 2U server below is U11–10; 3 of 12U are used.
    expect(svg).toContain('U12');
    expect(svg).toContain('U11–10');
    expect(svg).toContain('3 of 12U used');
  });

  it('draws the front face, a full-depth device at its units and a rear one counted, not drawn over it', () => {
    const panel = itemFixture('pp', 'patch_panel', { name: 'Front panel', units: 1 });
    const pdu = itemFixture('pdu', 'pdu', { name: 'Rear PDU', units: 1, face: 'back' });
    const nas = itemFixture('nas', 'server_nas', { name: 'Deep NAS', units: 2, fullDepth: true });
    const svg = rackElevationSvg('Rack 3', 12, [pdu, panel, nas]);
    // The PDU shares U12 with the panel on the back; the NAS needs both faces clear.
    expect(svg).toContain('Front panel');
    expect(svg).toContain('Deep NAS');
    expect(svg).toContain('U11–10');
    expect(svg).not.toContain('Rear PDU');
    expect(svg).toContain('3 of 12U used · front face; 1 on the back, listed below');
    // A rack with nothing on the back says nothing about it.
    expect(rackElevationSvg('Rack 4', 12, [panel, nas])).not.toContain('on the back');
  });

  it('says when a height was never set, and draws nothing for an empty rack', () => {
    const unsized = itemFixture('u', 'switch', { name: 'Mystery', units: null });
    expect(rackElevationSvg('Rack 2', null, [unsized])).toContain('unknown height');
    expect(rackElevationSvg('Empty', 6, [])).toBe('');
  });
});

describe('floorPlanSvg', () => {
  const room = shapeFixture({ kind: 'room', label: 'Closet' });
  const wall = shapeFixture({
    id: 'shape-2',
    kind: 'wall',
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
    ],
    z: 1,
  });
  const outlet = shapeFixture({
    id: 'shape-3',
    kind: 'marker',
    markerKind: 'outlet',
    points: [{ x: 200, y: 200 }],
    nodeName: 'Outlet 1',
    z: 2,
  });
  const note = shapeFixture({
    id: 'shape-4',
    kind: 'note',
    label: 'Riser',
    points: [{ x: 40, y: 40 }],
    z: 3,
  });

  it('draws the shapes, a key of the kinds present, and the palette with its light values', () => {
    const svg = floorPlanSvg(floorFixture(), [room, wall, outlet, note]);
    expect(svg).toContain('<svg');
    expect(svg).toContain('aria-label="Floor plan: Ground"');
    // The room outline and its name, the marker's node name, and the note text.
    expect(svg).toContain('<polygon');
    expect(svg).toContain('Closet');
    expect(svg).toContain('Outlet 1');
    expect(svg).toContain('Riser');
    // The key names each kind drawn, the outlet by its label.
    expect(svg).toContain('>Room<');
    expect(svg).toContain('>Wall<');
    expect(svg).toContain('>Outlet<');
    expect(svg).toContain('>Note<');
    // The accent that names a room and a marker is the report palette's, with
    // the light hex it always printed in as the fallback: dark on a dark
    // screen, and what it was on paper and anywhere else.
    expect(svg).toContain('var(--link, #1d47b3)');
    // No color leans on the stylesheet alone: every one names its light value.
    expect(svg).toContain('var(--');
    expect(svg.match(/var\(--[\w-]+\)/gu)).toBeNull();
  });

  // The key's words were 26 units to the plan's 23, its entries sat in fixed
  // 220-unit columns whatever their words, and every marker kind was the same
  // empty ring.
  describe('its key', () => {
    const markers = (['ap', 'camera', 'device'] as const).map((markerKind, at) =>
      shapeFixture({
        id: `marker-${markerKind}`,
        kind: 'marker',
        markerKind,
        points: [{ x: 600 + at * 200, y: 600 }],
        nodeName: `M${String(at)}`,
        z: at + 1,
      }),
    );
    it('writes its words at the size of the plan’s own labels', () => {
      const svg = floorPlanSvg(floorFixture(), [room, ...markers]);
      expect(svg).toContain('font-size="23" fill="var(--text, #1c2430)">Room</text>');
      expect(svg).not.toContain('font-size="26"');
    });

    it('draws each marker kind with its own glyph, as the plan does', () => {
      const svg = floorPlanSvg(floorFixture(), [room, ...markers]);
      for (const kind of ['ap', 'camera', 'device'] as const) {
        const glyph = `d="${ICON_PATHS[PLAN_MARKER_ICONS[kind]]}"`;
        // Once on the plan and once in the key.
        expect(svg.split(glyph)).toHaveLength(3);
      }
    });

    it('spaces each entry from the end of the words before it, evenly', () => {
      const svg = floorPlanSvg(floorFixture(), [room, wall, ...markers]);
      const entries = keyWords(svg);
      expect(entries.map((entry) => entry.text)).toEqual([
        'Room',
        'Wall',
        'Access point',
        'Camera',
        'Device',
      ]);
      // The space from one entry's words (by the same estimate the layout
      // uses) to the next entry's words is the same after a short word as
      // after a long one.
      const gaps = entries
        .slice(1)
        .map((entry, at) =>
          Math.round(entry.x - (entries[at]?.x ?? 0) - (entries[at]?.text.length ?? 0) * 23 * 0.6),
        );
      expect(new Set(gaps).size).toBe(1);
      expect(gaps[0]).toBeGreaterThan(23);
    });

    it('wraps onto another line on a narrow floor, and moves the plan down to make room', () => {
      const wide = floorPlanSvg(floorFixture(), [room, wall, ...markers]);
      const narrow = floorPlanSvg(floorFixture({ width: 500 }), [room, wall, ...markers]);
      expect(planShift(narrow)).toBeGreaterThan(planShift(wide));
      const lines = new Set(
        [
          ...narrow.matchAll(
            /<text x="[\d.]+" y="([\d.]+)" font-size="23" fill="var\(--text, #1c2430\)">(?:Room|Wall|Access point|Camera|Device)</gu,
          ),
        ].map((match) => match[1]),
      );
      expect(lines.size).toBeGreaterThan(1);
      for (const entry of keyWords(narrow)) {
        expect(entry.x + entry.text.length * 23 * 0.6).toBeLessThanOrEqual(500);
      }
    });
  });

  it('draws a scale bar only once the floor has a scale', () => {
    const withScale = floorPlanSvg(floorFixture({ scale: { unit: 'ft', factor: 0.05 } }), [wall]);
    expect(withScale).toContain('ft');
    expect(withScale).toContain('<rect');
    const withoutScale = floorPlanSvg(floorFixture(), [wall]);
    // The wall's own length read-out is suppressed without a scale.
    expect(withoutScale).not.toContain(' ft');
  });

  it('draws nothing for a floor with no shapes', () => {
    expect(floorPlanSvg(floorFixture(), [])).toBe('');
  });

  // Each markup kind prints in a layer group of its own, with a key.
  it('prints each markup kind in its own layer group, keyed, with the plan beneath', () => {
    const line = shapeFixture({
      id: 'shape-line',
      kind: 'line',
      points: [
        { x: 10, y: 10 },
        { x: 90, y: 40 },
      ],
      z: 5,
    });
    const arrow = shapeFixture({
      id: 'shape-arrow',
      kind: 'arrow',
      points: [
        { x: 10, y: 200 },
        { x: 200, y: 200 },
      ],
      label: 'Panel is here',
      z: 6,
    });
    const cloud = shapeFixture({
      id: 'shape-cloud',
      kind: 'cloud',
      points: [
        { x: 300, y: 300 },
        { x: 500, y: 300 },
        { x: 500, y: 450 },
      ],
      label: 'Revised',
      z: 7,
    });
    const svg = floorPlanSvg(floorFixture(), [room, line, arrow, cloud]);
    // One group per layer drawn, base first, and nothing for a layer with
    // nothing on it (there is no note here).
    expect(svg).toContain('<g data-layer="plan"');
    expect(svg).toContain('<g data-layer="line"');
    expect(svg).toContain('<g data-layer="arrow"');
    expect(svg).toContain('<g data-layer="cloud"');
    expect(svg).not.toContain('data-layer="note"');
    expect(svg.indexOf('data-layer="plan"')).toBeLessThan(svg.indexOf('data-layer="cloud"'));
    // The arrow's head and the cloud's scallops are drawn, and both markups
    // carry the words typed on them.
    expect(svg).toContain('Panel is here');
    expect(svg).toContain('Revised');
    expect(svg).toContain('<path d="M 300 300 A ');
    // The key names each markup layer that was drawn.
    expect(svg).toContain('>Freehand lines<');
    expect(svg).toContain('>Arrows<');
    expect(svg).toContain('>Revision clouds<');
  });

  // A room's name sat at its center, on the device marker there and under that
  // marker's own name. The report now places its words with the layout the
  // screen canvas uses (shared/plan-labels.ts).
  it('writes a room’s name clear of the marker at its center and of that marker’s name, on a halo', () => {
    const operatory = shapeFixture({ kind: 'room', label: 'Operatory 1' });
    const workstation = shapeFixture({
      id: 'shape-ws',
      kind: 'marker',
      markerKind: 'device',
      points: [{ x: 200, y: 150 }],
      nodeName: 'WS-OP1',
      z: 1,
    });
    const svg = floorPlanSvg(floorFixture(), [operatory, workstation]);
    const baseline = (words: string): number => {
      const match = new RegExp(
        String.raw`<text x="[\d.]+" y="([\d.]+)"[^>]*>${words}</text>`,
        'u',
      ).exec(svg);
      if (match?.[1] === undefined) {
        throw new Error(`${words} is not written`);
      }
      return Number(match[1]);
    };
    const room = baseline('Operatory 1');
    const marker = baseline('WS-OP1');
    // The marker's ring spans y 130–170; neither line of words crosses it.
    for (const line of [ink(room), ink(marker)]) {
      expect(line.bottom <= 130 || line.top >= 170).toBe(true);
    }
    // And the two names are a line apart, not on top of each other.
    expect(Math.abs(room - marker)).toBeGreaterThanOrEqual(23);
    expect(svg).toContain('paint-order="stroke"');
  });

  it('draws a punch pin as a marker and names it in the key', () => {
    const punch = shapeFixture({
      id: 'shape-punch',
      kind: 'marker',
      markerKind: 'punch',
      points: [{ x: 120, y: 120 }],
      label: 'Faceplate cracked',
      z: 4,
    });
    const svg = floorPlanSvg(floorFixture(), [room, punch]);
    expect(svg).toContain('Faceplate cracked');
    expect(svg).toContain('>Punch pin<');
    // A punch pin records a fault, so it belongs on the plan layer, not with
    // the markups that annotate it.
    expect(svg).not.toContain('data-layer="punch"');
  });

  it('draws a camera field-of-view wedge and legend swatch only when a camera has fov', () => {
    const camWithout = shapeFixture({
      id: 'cam-plain',
      kind: 'marker',
      markerKind: 'camera',
      points: [{ x: 100, y: 100 }],
      label: 'CAM-01',
      z: 1,
    });
    const plainSvg = floorPlanSvg(floorFixture(), [camWithout]);
    expect(plainSvg).not.toContain('data-fov-for=');
    expect(plainSvg).not.toContain('>Field of view<');

    const camWith = shapeFixture({
      id: 'cam-fov',
      kind: 'marker',
      markerKind: 'camera',
      points: [{ x: 300, y: 200 }],
      fov: { heading: 90, angle: 90, range: 180 },
      label: 'CAM-02',
      z: 2,
    });
    const withSvg = floorPlanSvg(floorFixture(), [camWith]);
    expect(withSvg).toContain('data-fov-for="cam-fov"');
    expect(withSvg).toContain('>Field of view<');
    // The cone path appears before the camera's marker ring so the ring stays on top.
    expect(withSvg.indexOf('data-fov-for="cam-fov"')).toBeLessThan(withSvg.indexOf('cx="300"'));
  });
});
