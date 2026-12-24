// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { PLAN_SNAP_ANGLE_DEGREES, PLAN_SNAP_UNITS } from './constants.ts';
import {
  BLANK_PLAN_SIZE,
  enclosingRooms,
  arrowHead,
  boundingBox,
  calibrateScale,
  cameraFovPath,
  cloudPath,
  planPointToGeo,
  clampToPlan,
  distance,
  formatLength,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
  polylineLength,
  readLength,
  rectanglePoints,
  scaleBar,
  sheetPlanSize,
  snapRightAngle,
  snapToEndpoint,
} from './plan-geometry.ts';

// The floor-plan geometry is pure and exact: a wall's length, a room's area,
// a right-angle snap, and a scale bar all come out the same every time, so the
// canvas, the scale readout, and these tests agree to the last decimal.

describe('the drawing space for a sheet', () => {
  it('keeps the sheet’s proportions, as large as fits in a blank floor', () => {
    expect(sheetPlanSize(null)).toEqual(BLANK_PLAN_SIZE);
    // The blank floor's own 4:3, a portrait page, and a wide strip.
    expect(sheetPlanSize({ width: 4000, height: 3000 })).toEqual({ width: 1600, height: 1200 });
    expect(sheetPlanSize({ width: 850, height: 1100 })).toEqual({ width: 927, height: 1200 });
    expect(sheetPlanSize({ width: 3000, height: 1000 })).toEqual({ width: 1600, height: 533 });
    expect(sheetPlanSize({ width: 10_000, height: 1 })).toEqual({ width: 1600, height: 1 });
  });
});

/** A room outline from x `from` to `to`, ten units tall, naming `nodeId` (or none). */
function outline(id: string, nodeId: string | null, from: number, to: number) {
  return {
    id,
    kind: 'room',
    nodeType: nodeId === null ? null : 'room',
    nodeId,
    points: rectanglePoints({ x: from, y: 0 }, { x: to, y: 10 }),
  };
}

describe('measuring', () => {
  it('takes the straight-line distance between two points', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(distance({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
  });

  it('sums a polyline and treats fewer than two points as no length', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 0, y: 10 },
        { x: 10, y: 10 },
      ]),
    ).toBe(20);
    expect(polylineLength([{ x: 5, y: 5 }])).toBe(0);
    expect(polylineLength([])).toBe(0);
  });
});

describe('shapes', () => {
  it('spans a rectangle from two opposite corners, clockwise from the first', () => {
    expect(rectanglePoints({ x: 1, y: 2 }, { x: 5, y: 8 })).toEqual([
      { x: 1, y: 2 },
      { x: 5, y: 2 },
      { x: 5, y: 8 },
      { x: 1, y: 8 },
    ]);
  });

  it('bounds a set of points, and a bare box for none', () => {
    expect(
      boundingBox([
        { x: 3, y: 9 },
        { x: -1, y: 4 },
        { x: 7, y: 1 },
      ]),
    ).toEqual({
      minX: -1,
      minY: 1,
      maxX: 7,
      maxY: 9,
    });
    expect(boundingBox([])).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
  });

  it('takes a polygon area by the shoelace, and zero for a degenerate one', () => {
    // A 4x6 rectangle.
    expect(polygonArea(rectanglePoints({ x: 0, y: 0 }, { x: 4, y: 6 }))).toBe(24);
    // A right triangle with legs 6 and 8.
    expect(
      polygonArea([
        { x: 0, y: 0 },
        { x: 6, y: 0 },
        { x: 0, y: 8 },
      ]),
    ).toBe(24);
    expect(
      polygonArea([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ]),
    ).toBe(0);
  });

  it('centers a polygon on the average of its vertices', () => {
    expect(polygonCentroid(rectanglePoints({ x: 0, y: 0 }, { x: 10, y: 4 }))).toEqual({
      x: 5,
      y: 2,
    });
    expect(polygonCentroid([])).toEqual({ x: 0, y: 0 });
  });

  it('knows a point inside a room from one outside it', () => {
    const room = rectanglePoints({ x: 0, y: 0 }, { x: 10, y: 10 });
    expect(pointInPolygon({ x: 5, y: 5 }, room)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, room)).toBe(false);
    expect(pointInPolygon({ x: -1, y: -1 }, room)).toBe(false);
  });

  it('lists the rooms whose outlines enclose a point, topmost first, skipping the shape itself', () => {
    const shapes = [
      outline('a', 'closet', 0, 10),
      outline('b', 'nook', 5, 15),
      // An outline that names no room is a drawing, not a room.
      outline('c', null, 0, 20),
      { id: 'm', kind: 'marker', nodeType: 'item', nodeId: 'ap', points: [{ x: 7, y: 5 }] },
    ];
    expect(enclosingRooms({ x: 7, y: 5 }, shapes)).toEqual(['nook', 'closet']);
    expect(enclosingRooms({ x: 2, y: 5 }, shapes)).toEqual(['closet']);
    expect(enclosingRooms({ x: 30, y: 5 }, shapes)).toEqual([]);
    // The shape being placed never counts its own outline.
    expect(enclosingRooms({ x: 7, y: 5 }, shapes, 'b')).toEqual(['closet']);
  });
});

describe('drawing aids', () => {
  it('snaps a nearly-horizontal segment flat and a nearly-vertical one upright', () => {
    const from = { x: 0, y: 0 };
    // 2 units up over 100 across is about 1.1°, inside the threshold: flattened.
    expect(snapRightAngle(from, { x: 100, y: 2 })).toEqual({ x: 100, y: 0 });
    // 2 across over 100 up is about 1.1° off vertical: squared upright.
    expect(snapRightAngle(from, { x: 2, y: 100 })).toEqual({ x: 0, y: 100 });
    // A clear 45° diagonal is left as drawn.
    expect(snapRightAngle(from, { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
    // A zero-length segment cannot be angled.
    expect(snapRightAngle(from, from)).toEqual(from);
  });

  it('respects the snap-angle threshold it is given', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 20 }; // about 11.3° off horizontal
    expect(snapRightAngle(from, to, PLAN_SNAP_ANGLE_DEGREES)).toEqual(to);
    expect(snapRightAngle(from, to, 15)).toEqual({ x: 100, y: 0 });
  });

  it('snaps a point onto the nearest endpoint within reach, and leaves a far one', () => {
    const endpoints = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(snapToEndpoint({ x: 3, y: 4 }, endpoints, PLAN_SNAP_UNITS)).toEqual({ x: 0, y: 0 });
    expect(snapToEndpoint({ x: 50, y: 50 }, endpoints, PLAN_SNAP_UNITS)).toEqual({ x: 50, y: 50 });
    expect(snapToEndpoint({ x: 5, y: 5 }, [], PLAN_SNAP_UNITS)).toEqual({ x: 5, y: 5 });
  });

  it('pulls a point back inside the floor', () => {
    expect(clampToPlan({ x: -10, y: 5 }, 1600, 1200)).toEqual({ x: 0, y: 5 });
    expect(clampToPlan({ x: 5, y: 5000 }, 1600, 1200)).toEqual({ x: 5, y: 1200 });
    expect(clampToPlan({ x: 800, y: 600 }, 1600, 1200)).toEqual({ x: 800, y: 600 });
  });
});

describe('scale', () => {
  it('fixes a scale from a measured length and refuses a nonsense one', () => {
    // A wall drawn 400 units long, said to be 10 ft: 0.025 ft per unit.
    expect(calibrateScale(400, 10, 'ft')).toEqual({ unit: 'ft', factor: 0.025 });
    expect(calibrateScale(0, 10, 'ft')).toBeNull();
    expect(calibrateScale(400, 0, 'ft')).toBeNull();
    expect(calibrateScale(400, Number.POSITIVE_INFINITY, 'm')).toBeNull();
  });

  it('reads a length through the scale, and says nothing without one', () => {
    const scale = { unit: 'ft' as const, factor: 0.025 };
    expect(readLength(800, scale)).toBe(20);
    expect(readLength(800, null)).toBeNull();
    expect(formatLength(800, scale)).toBe('20.0 ft');
    expect(formatLength(800, null)).toBe('—');
  });

  it('draws a tidy scale bar at about a quarter of the canvas, or none without a scale', () => {
    const scale = { unit: 'ft' as const, factor: 0.025 };
    // A quarter of 1600 units is 400 units = 10 ft, already tidy.
    const bar = scaleBar(scale, 1600);
    expect(bar).toEqual({ units: 400, length: 10, unit: 'ft', label: '10 ft' });
    // A coarser scale rounds down to a 1/2/5 length that fits.
    const coarse = scaleBar({ unit: 'm', factor: 0.1 }, 1600);
    expect(coarse?.length).toBe(20);
    expect(coarse?.units).toBe(200);
    expect(scaleBar(null, 1600)).toBeNull();
    expect(scaleBar(scale, 0)).toBeNull();
  });
});

/** A point read to whole units, so a trigonometric near-zero reads as zero. */
function rounded(
  point: { x: number; y: number } | undefined,
): { x: number; y: number } | undefined {
  return point === undefined ? undefined : { x: Math.round(point.x), y: Math.round(point.y) };
}

// The markup shapes. Both are pure geometry, so the canvas, the report, and
// these tests draw the same arrowhead and the same scallops.
describe('markups', () => {
  it('points an arrowhead the way the last segment was drawn', () => {
    const head = arrowHead(
      [
        { x: 0, y: 100 },
        { x: 100, y: 100 },
      ],
      10,
      90,
    );
    // Barbs at 90 degrees either side of a rightward shaft stand square to it:
    // both level with the tip, 10 units above and below it.
    expect(head?.map((point) => rounded(point))).toEqual([
      { x: 100, y: 110 },
      { x: 100, y: 100 },
      { x: 100, y: 90 },
    ]);
  });

  it('turns the head with the shaft, so an upward arrow points up', () => {
    const head = arrowHead(
      [
        { x: 50, y: 100 },
        { x: 50, y: 0 },
      ],
      10,
      90,
    );
    expect(head?.map((point) => rounded(point))).toEqual([
      { x: 60, y: 0 },
      { x: 50, y: 0 },
      { x: 40, y: 0 },
    ]);
  });

  it('takes its direction from the last point that is not the tip', () => {
    const head = arrowHead(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 0 },
      ],
      10,
      0,
    );
    // With no spread the barbs sit on the shaft, 10 units back from the tip.
    expect(rounded(head?.[0])).toEqual({ x: 90, y: 0 });
    expect(rounded(head?.[1])).toEqual({ x: 100, y: 0 });
  });

  it('has no head when there is no direction to take', () => {
    expect(arrowHead([{ x: 5, y: 5 }])).toBeNull();
    expect(
      arrowHead([
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ]),
    ).toBeNull();
    expect(arrowHead([])).toBeNull();
  });

  it('draws a cloud as one closed path of scalloped arcs, one per arc length', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const path = cloudPath(square, 50);
    expect(path.startsWith('M 0 0')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    // Four 100-unit edges cut into 50-unit scallops: eight arcs.
    expect(path.match(/A /gu)?.length).toBe(8);
    // Every arc bulges outward, so each carries the same sweep flag on a
    // square drawn clockwise; the radius is the chord times the bulge.
    expect(path).toContain('A 31 31 0 0 1 50 0');
  });

  it('gives a fatter cloud a whole scallop per edge however short the edge', () => {
    const tiny = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(cloudPath(tiny, 500).match(/A /gu)?.length).toBe(3);
  });

  it('draws nothing at all until a cloud has three corners', () => {
    expect(cloudPath([{ x: 0, y: 0 }])).toBe('');
    expect(
      cloudPath([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toBe('');
  });
});

// Two matched points place a whole floor on the earth.
describe('geo alignment', () => {
  /** A floor aligned north-up: 1000 plan units east is 0.001 degrees of longitude. */
  const northUp = {
    a: { point: { x: 0, y: 1000 }, latitude: 40, longitude: -73 },
    b: { point: { x: 1000, y: 1000 }, latitude: 40, longitude: -73 + 0.001 },
  };

  it('puts each anchor exactly where it was said to be', () => {
    expect(planPointToGeo(northUp, northUp.a.point)).toEqual({ latitude: 40, longitude: -73 });
    const second = planPointToGeo(northUp, northUp.b.point);
    expect(second?.latitude).toBeCloseTo(40, 10);
    expect(second?.longitude).toBeCloseTo(-73 + 0.001, 10);
  });

  it('reads plan up as north, not as south', () => {
    // Half the span north of the first anchor, in plan units, is up the page.
    const above = planPointToGeo(northUp, { x: 0, y: 500 });
    expect(above?.latitude).toBeGreaterThan(40);
    const below = planPointToGeo(northUp, { x: 0, y: 1100 });
    expect(below?.latitude).toBeLessThan(40);
  });

  it('turns the whole plan when the two points say it is turned', () => {
    // The same two plan points, said to run north instead of east.
    const turned = {
      a: { point: { x: 0, y: 1000 }, latitude: 40, longitude: -73 },
      b: { point: { x: 1000, y: 1000 }, latitude: 40.001, longitude: -73 },
    };
    const along = planPointToGeo(turned, { x: 500, y: 1000 });
    expect(along?.latitude).toBeCloseTo(40.0005, 9);
    expect(along?.longitude).toBeCloseTo(-73, 9);
  });

  it('says nothing rather than guessing when the two plan points are the same', () => {
    expect(
      planPointToGeo(
        {
          a: { point: { x: 10, y: 10 }, latitude: 40, longitude: -73 },
          b: { point: { x: 10, y: 10 }, latitude: 41, longitude: -72 },
        },
        { x: 20, y: 20 },
      ),
    ).toBeNull();
  });
});

describe('cameraFovPath', () => {
  it('builds a compass-oriented SVG wedge, large-arc flag over 180°, and full circle at 360°', () => {
    // Heading 90° (pointing right/+x), 180° opening → from (100, 0) clockwise to (100, 200).
    expect(cameraFovPath({ x: 100, y: 100 }, { heading: 90, angle: 180, range: 100 })).toBe(
      'M 100 100 L 100 0 A 100 100 0 0 1 100 200 Z',
    );
    // Heading 0° (pointing up/-y), 240° opening → large-arc flag 1.
    const wide = cameraFovPath({ x: 200, y: 200 }, { heading: 0, angle: 240, range: 100 });
    expect(wide).toContain('A 100 100 0 1 1 ');
    // 360° fisheye dome → two-arc circle path without a center radial line.
    expect(cameraFovPath({ x: 50, y: 80 }, { heading: 0, angle: 360, range: 40 })).toBe(
      'M 50 40 A 40 40 0 1 1 50 120 A 40 40 0 1 1 50 40 Z',
    );
  });

  it('returns null for non-positive or non-finite FOV dimensions', () => {
    expect(cameraFovPath({ x: 100, y: 100 }, { heading: 0, angle: 0, range: 100 })).toBeNull();
    expect(cameraFovPath({ x: 100, y: 100 }, { heading: 0, angle: 90, range: 0 })).toBeNull();
    expect(
      cameraFovPath({ x: 100, y: 100 }, { heading: Number.NaN, angle: 90, range: 100 }),
    ).toBeNull();
  });
});
