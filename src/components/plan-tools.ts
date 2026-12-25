// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PLAN_NUDGE_UNITS } from '../../shared/constants.ts';
import {
  isRackOnly,
  ITEM_TYPE_DEFINITIONS,
  ITEM_TYPES,
  type ItemType,
} from '../../shared/item-types.ts';
import {
  boundingBox,
  clampToPlan,
  type PlanPoint,
  rectanglePoints,
} from '../../shared/plan-geometry.ts';
import { PLAN_DEFAULT_SPAN_RATIO, PLAN_NUDGE_SHIFT_MULTIPLIER } from '../constants.ts';
import { t } from '../i18n/index.ts';
import type { IconName } from '../../shared/icons.ts';
import type {
  PlanMarkerKind,
  PlanShape,
  PlanShapeKind,
  PlanShapeNodeType,
} from '../../shared/schemas/plan-floor.ts';

// The drawing palette's vocabulary: what each tool is, the glyph it wears, and
// what it draws. Kept apart from the components so the palette, the canvas,
// and the tests name a tool the same way.

/** One tool of the drawing palette. */
export type ToolId =
  | 'select'
  | 'room'
  | 'wall'
  | 'outlet'
  | 'camera'
  | 'ap'
  | 'device'
  | 'punch'
  | 'note'
  | 'line'
  | 'arrow'
  | 'cloud'
  | 'scale'
  | 'align';

export interface Tool {
  readonly id: ToolId;
  readonly label: string;
  readonly icon: IconName;
  /** The shape kind this tool draws, or null for select and scale. */
  readonly kind: PlanShapeKind | null;
  /** For a marker tool, the marker it draws. */
  readonly marker: PlanMarkerKind | null;
}

/** The tool a pointer starts on and falls back to. */
const SELECT_TOOL: Tool = { id: 'select', label: 'Select', icon: 'move', kind: null, marker: null };

/**
 * The palette in the order it reads: pick, then areas, walls, markers, the
 * markups, and the two measuring tools. A markup says something about the plan
 * — a note, a freehand line, an arrow, a revision cloud — and names no node; a
 * punch pin is a marker like the rest, so it sits with them.
 */
export const PLAN_TOOLS: readonly Tool[] = [
  SELECT_TOOL,
  { id: 'room', label: 'Room', icon: 'box', kind: 'room', marker: null },
  { id: 'wall', label: 'Wall', icon: 'panel', kind: 'wall', marker: null },
  { id: 'outlet', label: 'Outlet', icon: 'outlet', kind: 'marker', marker: 'outlet' },
  { id: 'camera', label: 'Camera', icon: 'camera', kind: 'marker', marker: 'camera' },
  { id: 'ap', label: 'Access point', icon: 'wifi', kind: 'marker', marker: 'ap' },
  { id: 'device', label: 'Device', icon: 'device', kind: 'marker', marker: 'device' },
  { id: 'punch', label: 'Punch pin', icon: 'flag', kind: 'marker', marker: 'punch' },
  { id: 'note', label: 'Note', icon: 'pencil', kind: 'note', marker: null },
  { id: 'line', label: 'Freehand line', icon: 'scribble', kind: 'line', marker: null },
  { id: 'arrow', label: 'Arrow', icon: 'arrow-up-right', kind: 'arrow', marker: null },
  { id: 'cloud', label: 'Revision cloud', icon: 'cloud', kind: 'cloud', marker: null },
  { id: 'scale', label: 'Set scale', icon: 'ruler', kind: null, marker: null },
  // Two points place the whole floor on the map; optional.
  { id: 'align', label: 'Place on map', icon: 'map-pin', kind: null, marker: null },
];

/** The tool with this id, or the select tool when the id is unknown. */
export function toolById(id: ToolId): Tool {
  return PLAN_TOOLS.find((tool) => tool.id === id) ?? SELECT_TOOL;
}

/** How many points a shape of this kind needs before it can be committed. */
export const MIN_POINTS: Readonly<Record<PlanShapeKind, number>> = {
  room: 3,
  wall: 2,
  marker: 1,
  note: 1,
  // A markup needs as much as its shape means: two points for a line or an
  // arrow to have a direction, three for a cloud to ring an area.
  line: 2,
  arrow: 2,
  cloud: 3,
};

/**
 * The device types the palette can create on drop: every item type except the
 * rack-only fittings, which only make sense mounted in a rack and so are never
 * dropped onto a room's floor. Each option is a type and its label, in the
 * registry's order, for the "add a device" picker.
 */
export function placeableDeviceOptions(): readonly {
  readonly value: ItemType;
  readonly label: string;
}[] {
  return ITEM_TYPES.filter((type) => !isRackOnly(type)).map((type) => ({
    value: type,
    label: ITEM_TYPE_DEFINITIONS[type].label,
  }));
}

/** Which node types a marker of the given kind may link to; empty when it stands alone. */
export function linkTypesFor(marker: PlanMarkerKind | null): readonly PlanShapeNodeType[] {
  // A punch pin stands for a task, not for a node: it names the room it is in
  // through its position and the checklist step through its own column.
  if (marker === 'punch') {
    return [];
  }
  if (marker === 'device') {
    return ['item', 'rack'];
  }
  if (marker === 'drop' || marker === 'outlet') {
    return ['drop', 'item'];
  }
  return ['item'];
}

const PLAN_CENTER = 0.5;

/**
 * Default centered geometry for placing a floor-plan shape without pointer
 * dragging (WCAG 2.2 SC 2.5.7). Produces valid point counts for every
 * `PlanShapeKind`: 1 point for markers/notes, 2 horizontal points for
 * walls/lines/arrows, and 4 rectangle corners for rooms/clouds.
 */
export function defaultShapePoints(
  kind: PlanShapeKind,
  width: number,
  height: number,
): PlanPoint[] {
  const cx = width * PLAN_CENTER;
  const cy = height * PLAN_CENTER;
  if (kind === 'marker' || kind === 'note') {
    return [clampToPlan({ x: cx, y: cy }, width, height)];
  }
  const halfW = (width * PLAN_DEFAULT_SPAN_RATIO) / 2;
  const halfH = (height * PLAN_DEFAULT_SPAN_RATIO) / 2;
  if (['wall', 'line', 'arrow'].includes(kind)) {
    return [
      clampToPlan({ x: cx - halfW, y: cy }, width, height),
      clampToPlan({ x: cx + halfW, y: cy }, width, height),
    ];
  }
  return rectanglePoints(
    clampToPlan({ x: cx - halfW, y: cy - halfH }, width, height),
    clampToPlan({ x: cx + halfW, y: cy + halfH }, width, height),
  );
}

/**
 * Shift a floor-plan shape's points by `(dx, dy)` in floor unit space, clamping
 * the translation by the shape's bounding box so rooms and walls preserve their
 * dimensions when nudged against an edge.
 */
export function nudgePlanPoints(
  points: readonly PlanPoint[],
  dx: number,
  dy: number,
  width: number,
  height: number,
): PlanPoint[] {
  if (points.length === 0) {
    return [];
  }
  const box = boundingBox(points);
  const shiftX = Math.min(width - box.maxX, Math.max(-box.minX, dx));
  const shiftY = Math.min(height - box.maxY, Math.max(-box.minY, dy));
  return points.map((point) =>
    clampToPlan({ x: point.x + shiftX, y: point.y + shiftY }, width, height),
  );
}

/** The keys that press a focused shape, or set a point where the crosshair is. */
export const PLAN_PRESS_KEYS: ReadonlySet<string> = new Set([' ', 'Enter']);

const ARROW_KEYS: Readonly<Record<string, readonly [-1 | 0 | 1, -1 | 0 | 1]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * How far an arrow key moves the crosshair, a shape, or a corner, in plan
 * units: a small step, or a bigger one with Shift. Null for any other key.
 */
export function planKeyStep(event: {
  readonly key: string;
  readonly shiftKey: boolean;
}): PlanPoint | null {
  const way = ARROW_KEYS[event.key];
  if (way === undefined) {
    return null;
  }
  const units = PLAN_NUDGE_UNITS * (event.shiftKey ? PLAN_NUDGE_SHIFT_MULTIPLIER : 1);
  return { x: way[0] * units, y: way[1] * units };
}

/** A shape's points with one of them put somewhere else, inside the plan. */
export function movePlanCorner(
  points: readonly PlanPoint[],
  corner: number,
  to: PlanPoint,
  width: number,
  height: number,
): PlanPoint[] {
  return points.map((point, index) => (index === corner ? clampToPlan(to, width, height) : point));
}

/** The kinds whose points ring an area, so each is a corner rather than a point along a line. */
export function hasCorners(kind: PlanShapeKind): boolean {
  return kind === 'room' || kind === 'cloud';
}

/** The words a shape shows: the node it names, or its own typed label. */
export function planShapeText(shape: PlanShape): string {
  return shape.nodeName === '' ? shape.label : shape.nodeName;
}

/**
 * What each shape is called where it cannot be seen: a marker by the device it
 * stands for, any other shape by its kind and its words ("Room: Reception"),
 * and one with no words by its kind and its place among those ("Wall 3").
 */
export function planShapeNames(shapes: readonly PlanShape[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const unnamed = new Map<string, number>();
  for (const shape of shapes) {
    const kind =
      PLAN_TOOLS.find((tool) => tool.kind === shape.kind && tool.marker === shape.markerKind)
        ?.label ?? t('plan_canvas.marker');
    const text = planShapeText(shape);
    if (text === '') {
      const number = (unnamed.get(kind) ?? 0) + 1;
      unnamed.set(kind, number);
      names.set(shape.id, t('plan_canvas.numbered_shape', { kind, number }));
    } else if (shape.kind === 'marker' && shape.nodeName !== '') {
      names.set(shape.id, text);
    } else {
      names.set(shape.id, t('plan_canvas.named_shape', { kind, name: text }));
    }
  }
  return names;
}
