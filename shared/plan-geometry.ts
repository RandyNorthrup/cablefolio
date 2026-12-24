// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CAMERA_FOV_MAX_ANGLE,
  PLAN_ARROW_HEAD_DEGREES,
  PLAN_ARROW_HEAD_UNITS,
  PLAN_CLOUD_ARC_UNITS,
  PLAN_CLOUD_BULGE,
  PLAN_SCALE_BAR_TARGET,
  PLAN_SNAP_ANGLE_DEGREES,
  PLAN_SNAP_UNITS,
  PLAN_UNITS_HIGH,
  PLAN_UNITS_WIDE,
} from './constants.ts';

// The pure geometry a floor plan is drawn with. Every function here works in
// the floor's own coordinate space (abstract plan units, never pixels), so
// the same math runs in the browser while a wall is dragged and in the Node
// tests that prove it exact. Nothing here touches the DOM, fetch, or React.
//
// A floor's scale is one real-world length for one plan unit: a wall the
// technician says is 10 ft, drawn 400 units long, fixes 0.025 ft per unit, and
// every other length then reads off the same factor. Until a scale is set a
// length has no real value, and this module says so rather than inventing one.

/** A point in a floor's plan-unit space. */
export interface PlanPoint {
  readonly x: number;
  readonly y: number;
}

/** The space a floor is drawn in, in plan units. */
export interface PlanSize {
  readonly width: number;
  readonly height: number;
}

/** A floor with no sheet beneath it. */
export const BLANK_PLAN_SIZE: PlanSize = { width: PLAN_UNITS_WIDE, height: PLAN_UNITS_HIGH };

/**
 * The drawing space for a floor traced over a sheet: the sheet's own
 * proportions, as large as fits inside a blank floor's. A sheet stretched to
 * fill the blank one would draw a square room as a rectangle, and one scale
 * would not hold both across it and up it.
 */
export function sheetPlanSize(sheet: PlanSize | null): PlanSize {
  if (sheet === null) {
    return BLANK_PLAN_SIZE;
  }
  const fit = Math.min(PLAN_UNITS_WIDE / sheet.width, PLAN_UNITS_HIGH / sheet.height);
  return {
    width: Math.max(1, Math.round(sheet.width * fit)),
    height: Math.max(1, Math.round(sheet.height * fit)),
  };
}

/** The real-world unit a scale is measured in. */
export type ScaleUnit = 'ft' | 'm';

/** A floor's scale: how many real-world units one plan unit is worth. */
export interface PlanScale {
  readonly unit: ScaleUnit;
  /** Real-world units per plan unit; always finite and greater than zero. */
  readonly factor: number;
}

const HALF = 0.5;
const RIGHT_ANGLE_DEGREES = 90;
const STRAIGHT_ANGLE_DEGREES = 180;
const DEGREES_PER_RADIAN = STRAIGHT_ANGLE_DEGREES / Math.PI;
/** A polygon has an area only once it has three corners. */
const MIN_POLYGON_POINTS = 3;
/** The tidy leading digits a scale bar rounds its real length to (the 1-2-5 sequence). */
const NICE_STEP_LARGE = 5;
const NICE_STEPS = [1, 2, NICE_STEP_LARGE] as const;
const DECADE = 10;
/** How many decimals a length reads to before its unit. */
const LENGTH_DECIMALS = 1;

/** The straight-line distance between two points, in plan units. */
export function distance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The total length of a polyline through the given points, in plan units. */
export function polylineLength(points: readonly PlanPoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (previous !== undefined && current !== undefined) {
      total += distance(previous, current);
    }
  }
  return total;
}

/** The four corners of the axis-aligned rectangle spanned by two opposite corners. */
export function rectanglePoints(a: PlanPoint, b: PlanPoint): PlanPoint[] {
  return [
    { x: a.x, y: a.y },
    { x: b.x, y: a.y },
    { x: b.x, y: b.y },
    { x: a.x, y: b.y },
  ];
}

/** The bounding box of a set of points; a box with no width or height for an empty set. */
export function boundingBox(points: readonly PlanPoint[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

/** The signed-then-absolute area of a polygon (the shoelace formula), in square plan units. */
export function polygonArea(points: readonly PlanPoint[]): number {
  if (points.length < MIN_POLYGON_POINTS) {
    return 0;
  }
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (current !== undefined && next !== undefined) {
      sum += current.x * next.y - next.x * current.y;
    }
  }
  return Math.abs(sum) * HALF;
}

/** The average of a polygon's vertices — a stable anchor for its label. */
export function polygonCentroid(points: readonly PlanPoint[]): PlanPoint {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    sumX += point.x;
    sumY += point.y;
  }
  return { x: sumX / points.length, y: sumY / points.length };
}

/** Is the point inside the polygon? A ray-cast that counts crossings to its right. */
export function pointInPolygon(point: PlanPoint, polygon: readonly PlanPoint[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index];
    const b = polygon[previous];
    if (a === undefined || b === undefined) {
      continue;
    }
    const straddles = a.y > point.y !== b.y > point.y;
    if (straddles && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** What the room lookup needs of a shape: a room outline that names a room, and its points. */
export interface OutlineLike {
  readonly id: string;
  readonly kind: string;
  readonly nodeType: string | null;
  readonly nodeId: string | null;
  readonly points: readonly PlanPoint[];
}

/**
 * The rooms whose outlines enclose `point`, topmost (last drawn) first, so the
 * first is the one a technician sees the marker in and the rest are the overlap
 * the app asks about. `shapes` is in draw order; the shape being placed is left
 * out so a marker never counts its own outline.
 */
export function enclosingRooms(
  point: PlanPoint,
  shapes: readonly OutlineLike[],
  excludeShapeId: string | null = null,
): string[] {
  const rooms: string[] = [];
  for (let index = shapes.length - 1; index >= 0; index -= 1) {
    const shape = shapes[index];
    if (
      shape !== undefined &&
      shape.id !== excludeShapeId &&
      shape.kind === 'room' &&
      shape.nodeType === 'room' &&
      shape.nodeId !== null &&
      !rooms.includes(shape.nodeId) &&
      pointInPolygon(point, shape.points)
    ) {
      rooms.push(shape.nodeId);
    }
  }
  return rooms;
}

/**
 * The three points an arrowhead is drawn through — barb, tip, barb — for a
 * polyline that ends at its last point. The barbs stand back along the shaft at
 * `degrees` either side of it, so the head points the way the last segment was
 * drawn. Null when the polyline has no last segment to take a direction from
 * (fewer than two points, or a zero-length tail), which is the honest answer:
 * an arrow with no direction has no head.
 */
export function arrowHead(
  points: readonly PlanPoint[],
  length: number = PLAN_ARROW_HEAD_UNITS,
  degrees: number = PLAN_ARROW_HEAD_DEGREES,
): [PlanPoint, PlanPoint, PlanPoint] | null {
  const tip = points.at(-1);
  // The direction is taken from the last point that is not the tip itself, so
  // a tap that repeats a point still points the way the line was going.
  const from = points.findLast((point) => tip !== undefined && distance(point, tip) > 0);
  if (tip === undefined || from === undefined) {
    return null;
  }
  const shaft = Math.atan2(tip.y - from.y, tip.x - from.x);
  const spread = degrees / DEGREES_PER_RADIAN;
  const barb = (angle: number): PlanPoint => ({
    x: tip.x - length * Math.cos(angle),
    y: tip.y - length * Math.sin(angle),
  });
  return [barb(shaft - spread), { x: tip.x, y: tip.y }, barb(shaft + spread)];
}

/**
 * A revision cloud's outline as an SVG path: the closed polygon `points`, every
 * edge cut into whole scallops of about `arcUnits` and each drawn as an arc
 * bulging away from the middle of the shape, the way a reviewer rings the part
 * of a sheet that changed. '' for anything that is not a polygon yet (fewer
 * than three corners), so a half-drawn cloud draws nothing rather than a
 * misleading curve.
 *
 * The bulge direction is decided per arc rather than assumed: SVG's sweep flag
 * 1 bulges to the left of the chord in the y-down plan space, so each arc takes
 * the flag that puts its bulge on the far side from the polygon's center,
 * whichever way round the corners were drawn.
 */
export function cloudPath(
  points: readonly PlanPoint[],
  arcUnits: number = PLAN_CLOUD_ARC_UNITS,
  bulge: number = PLAN_CLOUD_BULGE,
): string {
  if (points.length < MIN_POLYGON_POINTS) {
    return '';
  }
  const centre = polygonCentroid(points);
  const first = points[0];
  if (first === undefined) {
    return '';
  }
  const parts = [`M ${String(first.x)} ${String(first.y)}`];
  for (let index = 0; index < points.length; index += 1) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    if (from === undefined || to === undefined) {
      continue;
    }
    const span = distance(from, to);
    const scallops = Math.max(1, Math.round(span / arcUnits));
    for (let step = 1; step <= scallops; step += 1) {
      const start = {
        x: from.x + ((to.x - from.x) * (step - 1)) / scallops,
        y: from.y + ((to.y - from.y) * (step - 1)) / scallops,
      };
      const end = {
        x: from.x + ((to.x - from.x) * step) / scallops,
        y: from.y + ((to.y - from.y) * step) / scallops,
      };
      const chord = distance(start, end);
      if (chord === 0) {
        continue;
      }
      // Rotating the chord by -90 degrees gives the side sweep flag 1 bulges
      // towards; the flag flips when that side faces the middle of the shape.
      const outward = { x: end.y - start.y, y: start.x - end.x };
      const away = outward.x * (start.x - centre.x) + outward.y * (start.y - centre.y);
      const radius = chord * bulge;
      parts.push(
        `A ${String(radius)} ${String(radius)} 0 0 ${away >= 0 ? '1' : '0'} ${String(end.x)} ${String(end.y)}`,
      );
    }
  }
  parts.push('Z');
  return parts.join(' ');
}

/** Somewhere on the plan, and where that place is on the earth. */
export interface PlanAnchorLike {
  readonly point: PlanPoint;
  readonly latitude: number;
  readonly longitude: number;
}

/** The two points that place a floor on the map. */
export interface PlanAlignmentLike {
  readonly a: PlanAnchorLike;
  readonly b: PlanAnchorLike;
}

/** A place on the earth, as the map draws it. */
export interface GeoPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * Where a plan point is on the earth, given the two points a floor is aligned
 * by. A flat drawing at one scale maps to the ground by a similarity — a
 * rotation, a scale, and an offset — and two matched points fix all three, so
 * this is the exact answer rather than a fit.
 *
 * Degrees are worked in a local flat frame around the first anchor: a degree
 * of latitude is a degree, and a degree of longitude is narrowed by the cosine
 * of the latitude. Over one building that is exact to well under the width of
 * a wall, which is all a device marker on a map needs.
 *
 * Null when the alignment fixes nothing — the two plan points are the same
 * point, so there is no direction or scale to read, or the arithmetic did not
 * land on a real coordinate. It never guesses a position it cannot derive.
 */
export function planPointToGeo(alignment: PlanAlignmentLike, point: PlanPoint): GeoPoint | null {
  const { a, b } = alignment;
  // The plan is worked with y up, the way the earth is, so the rotation the
  // two points fix comes out the right way round rather than mirrored.
  const planX = b.point.x - a.point.x;
  const planY = -(b.point.y - a.point.y);
  const span = Math.hypot(planX, planY);
  if (span === 0) {
    return null;
  }
  const narrowing = Math.cos(((a.latitude + b.latitude) / 2) * (Math.PI / STRAIGHT_ANGLE_DEGREES));
  const geoX = (b.longitude - a.longitude) * narrowing;
  const geoY = b.latitude - a.latitude;
  // The complex ratio geo/plan is the rotation and scale together; applying it
  // to the offset from the first anchor gives every other point.
  const scale = planX * planX + planY * planY;
  const rotationX = (geoX * planX + geoY * planY) / scale;
  const rotationY = (geoY * planX - geoX * planY) / scale;
  const offsetX = point.x - a.point.x;
  const offsetY = -(point.y - a.point.y);
  const east = rotationX * offsetX - rotationY * offsetY;
  const north = rotationY * offsetX + rotationX * offsetY;
  const longitude = a.longitude + (narrowing === 0 ? 0 : east / narrowing);
  const latitude = a.latitude + north;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }
  return { latitude, longitude };
}

/** A point pulled back inside a floor of the given size. */
export function clampToPlan(point: PlanPoint, width: number, height: number): PlanPoint {
  return {
    x: Math.min(width, Math.max(0, point.x)),
    y: Math.min(height, Math.max(0, point.y)),
  };
}

/**
 * Snap a segment to the nearest right angle when it is close to one, so a
 * wall drawn by hand reads square. `to` moves onto the horizontal or the
 * vertical through `from`; a segment far from either axis is left as drawn.
 */
export function snapRightAngle(
  from: PlanPoint,
  to: PlanPoint,
  thresholdDegrees: number = PLAN_SNAP_ANGLE_DEGREES,
): PlanPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) {
    return to;
  }
  const angle = Math.abs((Math.atan2(dy, dx) * DEGREES_PER_RADIAN) % STRAIGHT_ANGLE_DEGREES);
  const fromHorizontal = Math.min(angle, STRAIGHT_ANGLE_DEGREES - angle);
  const fromVertical = Math.abs(angle - RIGHT_ANGLE_DEGREES);
  if (fromHorizontal <= thresholdDegrees && fromHorizontal <= fromVertical) {
    return { x: to.x, y: from.y };
  }
  if (fromVertical <= thresholdDegrees) {
    return { x: from.x, y: to.y };
  }
  return to;
}

/**
 * Snap a point onto the nearest of the given endpoints when one is within
 * reach, so a wall meets a wall exactly rather than a pixel short.
 */
export function snapToEndpoint(
  point: PlanPoint,
  endpoints: readonly PlanPoint[],
  thresholdUnits: number = PLAN_SNAP_UNITS,
): PlanPoint {
  let best: PlanPoint | null = null;
  let bestDistance = thresholdUnits;
  for (const endpoint of endpoints) {
    const gap = distance(point, endpoint);
    if (gap <= bestDistance) {
      best = endpoint;
      bestDistance = gap;
    }
  }
  return best ?? point;
}

/**
 * The scale a measured segment fixes: the real length the technician typed
 * over the length they drew. A zero-length measurement or a non-positive real
 * length fixes nothing, so it returns null rather than an infinite factor.
 */
export function calibrateScale(
  measuredUnits: number,
  realLength: number,
  unit: ScaleUnit,
): PlanScale | null {
  if (measuredUnits <= 0 || realLength <= 0 || !Number.isFinite(realLength)) {
    return null;
  }
  return { unit, factor: realLength / measuredUnits };
}

/** A length in plan units read in real-world units, or null when the floor has no scale. */
export function readLength(units: number, scale: PlanScale | null): number | null {
  return scale === null ? null : units * scale.factor;
}

/** "12.3 ft" for a measured length, or an em dash when the floor has no scale yet. */
export function formatLength(units: number, scale: PlanScale | null): string {
  const real = readLength(units, scale);
  return real === null ? '—' : `${real.toFixed(LENGTH_DECIMALS)} ${scale?.unit ?? ''}`.trim();
}

/** A tidy 1/2/5 × 10ⁿ real length at or just under the target. */
function niceLength(target: number): number {
  if (target <= 0) {
    return NICE_STEPS[0];
  }
  const exponent = Math.floor(Math.log10(target));
  const decade = DECADE ** exponent;
  let best = NICE_STEPS[0] * decade;
  for (const step of NICE_STEPS) {
    const candidate = step * decade;
    if (candidate <= target) {
      best = candidate;
    }
  }
  return best;
}

/** A scale bar: a tidy real length and the plan-unit width that draws it. */
export interface ScaleBar {
  /** The plan-unit length the bar is drawn at. */
  readonly units: number;
  /** The real-world length it stands for. */
  readonly length: number;
  readonly unit: ScaleUnit;
  /** "10 ft", ready to print under the bar. */
  readonly label: string;
}

/**
 * A scale bar for a canvas `canvasUnits` wide: a tidy real length that fills
 * about `PLAN_SCALE_BAR_TARGET` of it, and the plan-unit width to draw it at.
 * Null when the floor has no scale, so the caller draws no bar rather than a
 * meaningless one.
 */
export function scaleBar(
  scale: PlanScale | null,
  canvasUnits: number,
  targetFraction: number = PLAN_SCALE_BAR_TARGET,
): ScaleBar | null {
  if (scale === null || canvasUnits <= 0) {
    return null;
  }
  const targetReal = canvasUnits * targetFraction * scale.factor;
  const length = niceLength(targetReal);
  return {
    units: length / scale.factor,
    length,
    unit: scale.unit,
    label: `${String(length)} ${scale.unit}`,
  };
}

/** A camera marker's field-of-view wedge in abstract plan units. */
export interface CameraFov {
  /** Compass bearing in degrees [0, 360): 0 = top (-y), 90 = right (+x), clockwise. */
  readonly heading: number;
  /** Horizontal opening angle in degrees (10..360; 360 draws a full fisheye circle). */
  readonly angle: number;
  /** Reach of the cone in abstract plan units. */
  readonly range: number;
}

/** Round an SVG coordinate to one decimal place without trailing `.0`. */
function fmtCoord(value: number): string {
  const rounded = Number(value.toFixed(LENGTH_DECIMALS));
  return String(rounded === 0 ? 0 : rounded);
}

/**
 * SVG path `d` for a camera marker's field-of-view cone, drawn both on screen
 * (`PlanCanvas`) and in the printed report (`floorPlanSvg`). Compass heading
 * `0` points up (`-y`) and increases clockwise. A 360° angle returns a two-arc
 * circle path so fisheye domes render without a degenerate zero-length SVG arc.
 * Returns `null` for non-positive or non-finite values.
 */
export function cameraFovPath(origin: PlanPoint, fov: CameraFov): string | null {
  if (
    !Number.isFinite(origin.x) ||
    !Number.isFinite(origin.y) ||
    !Number.isFinite(fov.heading) ||
    !Number.isFinite(fov.angle) ||
    !Number.isFinite(fov.range) ||
    fov.angle <= 0 ||
    fov.range <= 0
  ) {
    return null;
  }
  const r = fov.range;
  const rText = fmtCoord(r);
  if (fov.angle >= CAMERA_FOV_MAX_ANGLE) {
    const cx = fmtCoord(origin.x);
    const topY = fmtCoord(origin.y - r);
    const bottomY = fmtCoord(origin.y + r);
    return `M ${cx} ${topY} A ${rText} ${rText} 0 1 1 ${cx} ${bottomY} A ${rText} ${rText} 0 1 1 ${cx} ${topY} Z`;
  }
  const startRad = (fov.heading - fov.angle * HALF - RIGHT_ANGLE_DEGREES) / DEGREES_PER_RADIAN;
  const endRad = (fov.heading + fov.angle * HALF - RIGHT_ANGLE_DEGREES) / DEGREES_PER_RADIAN;
  const x1 = fmtCoord(origin.x + Math.cos(startRad) * r);
  const y1 = fmtCoord(origin.y + Math.sin(startRad) * r);
  const x2 = fmtCoord(origin.x + Math.cos(endRad) * r);
  const y2 = fmtCoord(origin.y + Math.sin(endRad) * r);
  const largeArc = fov.angle > STRAIGHT_ANGLE_DEGREES ? 1 : 0;
  return `M ${fmtCoord(origin.x)} ${fmtCoord(origin.y)} L ${x1} ${y1} A ${rText} ${rText} 0 ${String(largeArc)} 1 ${x2} ${y2} Z`;
}
