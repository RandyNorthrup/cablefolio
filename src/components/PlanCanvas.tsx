// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useId,
  useRef,
  useState,
} from 'react';
import { ICON_PATHS, PLAN_MARKER_ICONS } from '../../shared/icons.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  arrowHead,
  cameraFovPath,
  clampToPlan,
  cloudPath,
  distance,
  formatLength,
  type PlanPoint,
  polylineLength,
  rectanglePoints,
  scaleBar,
  snapRightAngle,
  snapToEndpoint,
} from '../../shared/plan-geometry.ts';
import { layoutPlanLabels, type PlacedPlanLabel } from '../../shared/plan-labels.ts';
import { lineDropId, type PlanLine } from '../../shared/plan-lines.ts';
import { isCameraShape } from '../../shared/schemas/plan-floor.ts';
import { useElementWidth } from '../hooks/use-element-width.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import {
  hasCorners,
  MIN_POINTS,
  movePlanCorner,
  nudgePlanPoints,
  PLAN_PRESS_KEYS,
  planKeyStep,
  planShapeNames,
  planShapeText,
  toolById,
  type ToolId,
} from './plan-tools.ts';
import styles from './PlanCanvas.module.css';
import { PeekCard, peekAt, type PeekPlace, peekPlaceAt } from './TopologyPeek.tsx';
import type { CapacityBand } from '../../shared/capacity.ts';
import type { ClientIndex } from '../../shared/connections.ts';
import type { ItemType } from '../../shared/item-types.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type {
  Floor,
  PlanPointValue,
  PlanShape,
  PlanShapeInput,
  PlanShapeKind,
  PlanShapeNodeType,
} from '../../shared/schemas/plan-floor.ts';

// The floor's drawing surface: an SVG in the floor's own unit space, so a
// shape sits at the same plan coordinate whatever width the column gives it.
// The underlay image (a traced plan photo) is the bottom layer; the shapes are
// drawn over it; a scale bar reads off the floor's scale. The active tool
// decides what a tap does — add a room or wall vertex, drop a marker or note,
// or measure a distance — and a half-drawn line is finished or canceled from
// the controls that appear while it is in progress. All of it works from the
// keyboard too: with a drawing tool, the surface takes the focus and the arrow
// keys move a crosshair that Enter taps at; with Select, every shape and the
// corners of the selected one take the focus, and the arrow keys move them.

/** The icon grid the glyph paths are drawn on, so a marker can scale one down. */
const ICON_GRID = 24;
const MARKER_ICON_INSET = 0.7;
/** The glyph fills a little over the marker's diameter, so it reads inside the ring. */
const MARKER_ICON_RATIO = 1.4;

// What keeps one size on screen however wide the plan is drawn, in CSS pixels:
// the words, the markers, the handles, the scale bar. The plan's geometry
// scales with the column; these are turned into plan units at the drawn scale,
// so a phone's plan is legible and a wide monitor's is not shouting. Before the
// plan has been measured it is taken as drawn at its own size (one unit a
// pixel).
const LABEL_PX = 12;
/**
 * A room's name: smaller than a device's, and drawn muted. At the devices' size
 * no small room on a phone had a clear place for its name, and on a desktop
 * "Reception" written under a device read as that device's second line.
 */
const ROOM_LABEL_PX = 10;
/**
 * The halo every word is drawn on, in the plan's ground, so a wall or a run
 * line under the words breaks round them rather than striking them through.
 * Set in screen pixels here and handed to the SVG in plan units: the
 * stylesheet's 4px was taken as four plan units, under one pixel on a phone.
 */
const HALO_PX = 5;
/**
 * The margin round the plan inside its frame: a device pinned at the plan's
 * edge sat jammed against the frame's border with its name cut off or left off.
 * Its marker and its name may now run into it.
 */
const PLAN_MARGIN_PX = 16;
const LABEL_GAP_PX = 4;
const MARKER_PX = 11;
/** A marker's press area: the 44px target a thumb needs, around a smaller ring. */
const MARKER_HIT_PX = 22;
const VERTEX_PX = 5;
/** A corner's press area: small enough to leave a marker beside the corner its own. */
const CORNER_HIT_PX = 14;
const SCALE_BAR_INSET_PX = 12;
const SCALE_BAR_HEIGHT_PX = 4;
/** A drag shorter than this is a tap, so a plain select never nudges a shape. */
const DRAG_SLOP_PX = 4;
const PERCENT = 100;
/** How much of the plan, from its top, the note about the crosshair may cover. */
const AIM_NOTE_CLEARANCE = 0.3;

/** The sizes above in plan units, for the scale the plan is drawn at. */
interface PlanMetrics {
  readonly fontSize: number;
  readonly roomFontSize: number;
  readonly halo: number;
  /** How far a word may run past the plan's edge, into the frame's margin. */
  readonly bleed: number;
  readonly gap: number;
  readonly markerRadius: number;
  readonly hitRadius: number;
  readonly vertexRadius: number;
  readonly cornerHitRadius: number;
  readonly barInset: number;
  readonly barHeight: number;
  readonly dragSlop: number;
}

function planMetrics(unitsPerPixel: number): PlanMetrics {
  return {
    fontSize: LABEL_PX * unitsPerPixel,
    roomFontSize: ROOM_LABEL_PX * unitsPerPixel,
    halo: HALO_PX * unitsPerPixel,
    bleed: PLAN_MARGIN_PX * unitsPerPixel,
    gap: LABEL_GAP_PX * unitsPerPixel,
    markerRadius: MARKER_PX * unitsPerPixel,
    hitRadius: MARKER_HIT_PX * unitsPerPixel,
    vertexRadius: VERTEX_PX * unitsPerPixel,
    cornerHitRadius: CORNER_HIT_PX * unitsPerPixel,
    barInset: SCALE_BAR_INSET_PX * unitsPerPixel,
    barHeight: SCALE_BAR_HEIGHT_PX * unitsPerPixel,
    dragSlop: DRAG_SLOP_PX * unitsPerPixel,
  };
}

/** What counts as a node on this drawing for the shared hover card. */
const PLAN_NODE = '[data-node-id], [data-drop-id]';

/**
 * The data attribute that says which node a shape or a line stands for, read by
 * `targetOf`. A room or rack outline names no peekable node, and a patch line
 * is a link rather than a node, so both carry nothing.
 */
function nodeData(
  type: PlanShapeNodeType | null,
  id: string | null,
): Record<string, string> | null {
  if (id === null) {
    return null;
  }
  if (type === 'item') {
    return { 'data-node-id': id };
  }
  return type === 'drop' ? { 'data-drop-id': id } : null;
}

interface PlanCanvasProps {
  readonly floor: Floor;
  readonly shapes: readonly PlanShape[];
  readonly activeTool: ToolId;
  readonly selectedId: string | null;
  /** The node a device/outlet placement links to, when the editor has one chosen. */
  readonly activeLink: { readonly nodeType: PlanShapeNodeType; readonly nodeId: string } | null;
  /** The device type to create on drop, when the editor has one chosen and no existing node. */
  readonly createType: ItemType | null;
  /** The connection/run lines derived from the model, drawn between pinned markers. */
  readonly lines: readonly PlanLine[];
  /** The lines that belong to the selected marker's connection chain, overlaid on top. */
  readonly tracedLineIds: ReadonlySet<string>;
  /** How full each room outline reads, by room id; empty for no coloring. */
  readonly bands: ReadonlyMap<string, CapacityBand>;
  /**
   * The client index and its links: with them, a device marker, a run marker,
   * and a run line show the same hover card the map and the rack show. Without
   * them the drawing is unchanged and no card is drawn.
   */
  readonly index?: ClientIndex | undefined;
  readonly connections?: readonly Connection[] | undefined;
  readonly onSelect: (id: string) => void;
  readonly onCommit: (input: PlanShapeInput) => void;
  /** Which corner of the selected shape is the one to move. */
  readonly corner: number;
  readonly onPickCorner: (corner: number) => void;
  /**
   * Where a dragged shape or corner lands. Left out for an account that may not
   * move shapes (a field seat): a press then selects the shape and moves nothing.
   */
  readonly onMoveShape?: ((id: string, points: readonly PlanPointValue[]) => void) | undefined;
  /** Where an arrow key puts a shape or a corner: one step of a run of them. */
  readonly onStepShape: (id: string, points: readonly PlanPointValue[]) => void;
  /** The length, in plan units, of a two-point scale measurement. */
  readonly onMeasure: (units: number) => void;
  /** The two plan points tapped to place the floor on the map. */
  readonly onAlign: (a: PlanPointValue, b: PlanPointValue) => void;
}

/** The shape kinds drawn by tapping a vertex at a time (or dragging one out). */
type DrawKind = 'room' | 'wall' | 'line' | 'arrow' | 'cloud';
const DRAW_KINDS: readonly DrawKind[] = ['room', 'wall', 'line', 'arrow', 'cloud'];

/** The shape kind a tool draws by adding vertices, or null for anything else. */
function drawKindOf(tool: ToolId): DrawKind | null {
  const kind = toolById(tool).kind;
  return kind !== null && (DRAW_KINDS as readonly string[]).includes(kind)
    ? (kind as DrawKind)
    : null;
}

/** The kinds a drag rubber-bands out as an area: a room rectangle or a cloud round it. */
function isAreaKind(kind: DrawKind | null): boolean {
  return kind === 'room' || kind === 'cloud';
}

/** Where a pointer landed, in the floor's unit space; null before the SVG has a size. */
function pointIn(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  floor: Floor,
): PlanPoint | null {
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  return clampToPlan(
    {
      x: ((clientX - rect.left) / rect.width) * floor.width,
      y: ((clientY - rect.top) / rect.height) * floor.height,
    },
    floor.width,
    floor.height,
  );
}

/** How far along the plan a coordinate is, as a whole percentage. */
function percentOf(value: number, size: number): number {
  return Math.round((value / size) * PERCENT);
}

/** The "x,y x,y" string an SVG polygon or polyline reads. */
function pointsAttr(points: readonly PlanPoint[]): string {
  return points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ');
}

/** Every endpoint an in-progress line can snap to: the corners of the rooms and walls drawn. */
function shapeEndpoints(shapes: readonly PlanShape[]): PlanPoint[] {
  return shapes
    .filter((shape) => shape.kind === 'room' || shape.kind === 'wall')
    .flatMap((shape) => shape.points);
}

export function PlanCanvas({
  floor,
  shapes: savedShapes,
  activeTool,
  selectedId,
  activeLink,
  createType,
  lines,
  tracedLineIds,
  bands,
  index,
  connections = [],
  onSelect,
  onCommit,
  corner,
  onPickCorner,
  onMoveShape,
  onStepShape,
  onMeasure,
  onAlign,
}: PlanCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [frameRef, drawnWidth] = useElementWidth();
  const unitsPerPixel = drawnWidth > 0 ? floor.width / drawnWidth : 1;
  const metrics = planMetrics(unitsPerPixel);
  /** The marker or run line the pointer or the focus is on, and where it sits. */
  const [peekedPlace, setPeekedPlace] = useState<PeekPlace | null>(null);
  const [draft, setDraft] = useState<PlanPointValue[]>([]);
  const [cursor, setCursor] = useState<PlanPointValue | null>(null);
  const [measure, setMeasure] = useState<PlanPointValue[]>([]);
  /** The rubber-band being dragged out: a room's four corners, or a line's two ends. */
  const [drag, setDrag] = useState<PlanPoint[] | null>(null);
  /** The shape under the pointer, drawn where it has been dragged to so far. */
  const [dragged, setDragged] = useState<{ id: string; points: PlanPoint[] } | null>(null);
  const surfaceRef = useRef<SVGRectElement>(null);
  /** Where the keyboard's crosshair is, and whether it is showing. */
  const [aim, setAim] = useState<PlanPoint | null>(null);
  const [aiming, setAiming] = useState(false);
  /** The surface was pressed, so the focus that follows is the pointer's, not the keyboard's. */
  const pressedRef = useRef(false);
  const aimHintId = useId();

  const shapes =
    dragged === null
      ? savedShapes
      : savedShapes.map((shape) =>
          shape.id === dragged.id ? { ...shape, points: dragged.points } : shape,
        );
  const drawKind = drawKindOf(activeTool);
  const tool = toolById(activeTool);
  const selecting = activeTool === 'select';
  const names = planShapeNames(shapes);
  const endpoints = shapeEndpoints(shapes);

  /**
   * A raw point pulled onto a nearby endpoint, else squared to the last vertex.
   * A freehand line and an arrow are left exactly where the finger went: they
   * are markup, and squaring them would be the app deciding what was meant.
   */
  const snap = (point: PlanPoint): PlanPoint => {
    if (drawKind === 'line' || drawKind === 'arrow') {
      return point;
    }
    const onEndpoint = snapToEndpoint(point, endpoints);
    if (onEndpoint !== point) {
      return onEndpoint;
    }
    const last = draft.at(-1);
    return last === undefined ? point : snapRightAngle(last, point);
  };

  const at = (event: ReactPointerEvent<SVGRectElement>): PlanPoint | null => {
    const svg = svgRef.current;
    return svg === null ? null : pointIn(svg, event.clientX, event.clientY, floor);
  };

  /** A tap on the drawing surface, or Enter at the crosshair, dispatched by the active tool. */
  const tapAt = (point: PlanPoint) => {
    if (drawKind !== null) {
      setDraft((points) => [...points, snap(point)]);
      return;
    }
    // Both two-tap tools collect their pair the same way: the scale reads the
    // distance between them, the alignment reads where they are on the earth.
    if (activeTool === 'scale' || activeTool === 'align') {
      const next = [...measure, point];
      const [first, second] = next;
      if (next.length === 2 && first !== undefined && second !== undefined) {
        if (activeTool === 'scale') {
          onMeasure(distance(first, second));
        } else {
          onAlign(first, second);
        }
        setMeasure([]);
      } else {
        setMeasure(next);
      }
      return;
    }
    if (tool.kind === 'marker') {
      // A device marker needs somewhere to point: an existing device chosen to
      // link, or a device type to create on drop. Without either, the tap is
      // ignored so a device pin never lands attached to nothing.
      if (tool.marker === 'device' && activeLink === null && createType === null) {
        return;
      }
      onCommit({
        kind: 'marker',
        points: [point],
        markerKind: tool.marker,
        ...activeLink,
        ...(activeLink === null && createType !== null ? { createType } : {}),
      });
      return;
    }
    if (tool.kind === 'note') {
      onCommit({ kind: 'note', points: [point], label: 'Note' });
    }
  };

  const cancelDraft = () => {
    setDraft([]);
    setCursor(null);
  };

  const finishDraft = () => {
    if (drawKind !== null && draft.length >= MIN_POINTS[drawKind]) {
      onCommit({ kind: drawKind, points: draft });
    }
    cancelDraft();
  };

  /**
   * Finish and Cancel go once pressed. Pressed by key (a click no pointer made),
   * they hand the focus back to the surface rather than drop it.
   */
  const keepFocus = (event: ReactMouseEvent) => {
    if (event.detail === 0) {
      surfaceRef.current?.focus();
    }
  };

  /** Where the crosshair starts: where it was, else the pointer's last point, else the middle. */
  const aimPoint = aim ?? cursor ?? { x: floor.width / 2, y: floor.height / 2 };

  /** The drawing tools from the keyboard: the arrow keys aim, Enter taps, Escape starts over. */
  const onSurfaceKey = (event: ReactKeyboardEvent<SVGRectElement>) => {
    const step = planKeyStep(event);
    if (step !== null) {
      event.preventDefault();
      const next = clampToPlan(
        { x: aimPoint.x + step.x, y: aimPoint.y + step.y },
        floor.width,
        floor.height,
      );
      setAiming(true);
      setAim(next);
      setCursor(next);
    } else if (PLAN_PRESS_KEYS.has(event.key)) {
      event.preventDefault();
      setAiming(true);
      setAim(aimPoint);
      setCursor(aimPoint);
      tapAt(aimPoint);
    } else if (event.key === 'Escape' && (draft.length > 0 || measure.length > 0)) {
      event.preventDefault();
      cancelDraft();
      setMeasure([]);
    }
  };

  /** An endpoint-snapped point, squared to `anchor` when it caught no endpoint. */
  const snapFrom = (anchor: PlanPoint, raw: PlanPoint): PlanPoint => {
    const onEndpoint = snapToEndpoint(raw, endpoints);
    return onEndpoint === raw ? snapRightAngle(anchor, raw) : onEndpoint;
  };

  /**
   * A press on the surface: the tap still lands (a vertex, a marker, a scale
   * point), but a press that then moves rubber-bands a whole shape out in one
   * gesture — a room as a rectangle, a wall as a line, a scale as a measured
   * span — committed on release, touch and mouse alike. A drag only starts a
   * fresh shape, so a half-tapped polygon is left to its taps; snapping applies
   * to the dragged end exactly as to a tapped one.
   */
  const onSurfacePress = (event: ReactPointerEvent<SVGRectElement>) => {
    pressedRef.current = true;
    setAiming(false);
    setAim(null);
    const svg = svgRef.current;
    const rawStart = at(event);
    if (rawStart !== null) {
      tapAt(rawStart);
    }
    // The alignment's two taps are places, not a span, so it is never dragged.
    const canDrag = drawKind !== null || activeTool === 'scale';
    if (!canDrag || event.button !== 0 || svg === null || rawStart === null || draft.length > 0) {
      return;
    }
    const start = activeTool === 'scale' ? rawStart : snapToEndpoint(rawStart, endpoints);
    let moved = false;
    const geometry = (to: PlanPoint): PlanPoint[] =>
      isAreaKind(drawKind) ? rectanglePoints(start, to) : [start, to];
    // An area's far corner only snaps to endpoints (its sides are already
    // square); a line's end also squares to its start. The scale span and the
    // markups that are meant to be freehand are left unsnapped.
    const snapTo = (raw: PlanPoint): PlanPoint =>
      activeTool === 'scale' || drawKind === 'line' || drawKind === 'arrow'
        ? raw
        : isAreaKind(drawKind)
          ? snapToEndpoint(raw, endpoints)
          : snapFrom(start, raw);
    const move = (pointer: PointerEvent) => {
      const now = pointIn(svg, pointer.clientX, pointer.clientY, floor);
      if (now === null || (!moved && distance(start, now) < metrics.dragSlop)) {
        return;
      }
      if (!moved) {
        // The press-tap's artifact (a stray vertex or scale point) gives way to the drag.
        moved = true;
        setDraft([]);
        setMeasure([]);
      }
      setDrag(geometry(snapTo(now)));
    };
    const finish = (pointer: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      setDrag(null);
      const raw = pointIn(svg, pointer.clientX, pointer.clientY, floor);
      if (!moved || raw === null) {
        return;
      }
      if (drawKind === null) {
        onMeasure(distance(start, raw));
        setMeasure([]);
        return;
      }
      onCommit({ kind: drawKind, points: geometry(snapTo(raw)) });
      setDraft([]);
      setCursor(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
  };

  /**
   * Follow a press on a shape or a corner until it is let go: the shape is drawn
   * where `place` puts it as the pointer moves, and saved where it is dropped.
   */
  const dragPoints = (
    event: ReactPointerEvent<SVGGElement>,
    shape: PlanShape,
    place: (start: PlanPoint, now: PlanPoint) => PlanPoint[],
  ) => {
    const svg = svgRef.current;
    const start = svg === null ? null : pointIn(svg, event.clientX, event.clientY, floor);
    if (svg === null || start === null || onMoveShape === undefined) {
      return;
    }
    let moved: PlanPoint[] | null = null;
    const move = (pointer: PointerEvent) => {
      const now = pointIn(svg, pointer.clientX, pointer.clientY, floor);
      if (now === null || (moved === null && distance(start, now) < metrics.dragSlop)) {
        return;
      }
      moved = place(start, now);
      setDragged({ id: shape.id, points: moved });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      setDragged(null);
      if (moved !== null) {
        onMoveShape(shape.id, moved);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };

  /** Drag a whole shape across the plan; it keeps its form at the plan's edge. */
  const dragShape = (shape: PlanShape) => (event: ReactPointerEvent<SVGGElement>) => {
    if (!selecting || event.button !== 0) {
      return;
    }
    event.stopPropagation();
    onSelect(shape.id);
    dragPoints(event, shape, (start, now) =>
      nudgePlanPoints(shape.points, now.x - start.x, now.y - start.y, floor.width, floor.height),
    );
  };

  /**
   * Drag one corner of a shape. A room's, a cloud's, or a wall's catches the
   * corners of the other rooms and walls; a markup's goes where it is put.
   */
  const dragCorner = (shape: PlanShape, index: number) => {
    const others = shapeEndpoints(shapes.filter((other) => other.id !== shape.id));
    const free = shape.kind === 'line' || shape.kind === 'arrow';
    return (event: ReactPointerEvent<SVGGElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.stopPropagation();
      onPickCorner(index);
      dragPoints(event, shape, (_start, now) =>
        movePlanCorner(
          shape.points,
          index,
          free ? now : snapToEndpoint(now, others),
          floor.width,
          floor.height,
        ),
      );
    };
  };

  /** A shape's keys: Enter selects it, and the arrow keys move it. */
  const shapeKey = (shape: PlanShape) => (event: ReactKeyboardEvent<SVGGElement>) => {
    if (PLAN_PRESS_KEYS.has(event.key)) {
      event.preventDefault();
      onSelect(shape.id);
      return;
    }
    const step = onMoveShape === undefined ? null : planKeyStep(event);
    if (step !== null) {
      event.preventDefault();
      onSelect(shape.id);
      onStepShape(
        shape.id,
        nudgePlanPoints(shape.points, step.x, step.y, floor.width, floor.height),
      );
    }
  };

  /** The arrow keys on the selected shape's corner move that corner alone. */
  const cornerKey =
    (shape: PlanShape, index: number, from: PlanPoint) =>
    (event: ReactKeyboardEvent<SVGGElement>) => {
      const step = planKeyStep(event);
      if (step !== null) {
        event.preventDefault();
        onStepShape(
          shape.id,
          movePlanCorner(
            shape.points,
            index,
            { x: from.x + step.x, y: from.y + step.y },
            floor.width,
            floor.height,
          ),
        );
      }
    };

  const selected = shapes.find((shape) => shape.id === selectedId);
  // The corners of the selected shape, where it has more than the one point a
  // marker or a note has and the account may move it.
  const cornered =
    selecting && onMoveShape !== undefined && selected !== undefined && selected.points.length > 1
      ? selected
      : null;

  const bar = scaleBar(floor.scale, floor.width);
  // The plan keeps its proportions and fits the frame: no wider than the
  // column, no taller than the screen leaves room for (the CSS reads the two
  // numbers to cap the width a tall plan may take).
  const frameStyle: CSSProperties &
    Record<'--plan-w' | '--plan-h' | '--plan-px', number> &
    Record<'--plan-margin', string> = {
    padding: PLAN_MARGIN_PX,
    '--plan-w': floor.width,
    '--plan-h': floor.height,
    '--plan-px': unitsPerPixel,
    '--plan-margin': `${String(PLAN_MARGIN_PX)}px`,
  };
  // Where every shape's words go: sized for the screen, kept inside the plan,
  // and moved — or, for a crowded marker or wall, left off — so no two run into
  // each other.
  const labels = layoutPlanLabels(
    shapes.map((shape) => ({
      id: shape.id,
      kind: shape.kind,
      points: shape.points,
      text:
        shape.kind === 'wall'
          ? floor.scale === null
            ? ''
            : formatLength(polylineLength(shape.points), floor.scale)
          : shape.kind === 'note'
            ? shape.label
            : planShapeText(shape),
    })),
    {
      width: floor.width,
      height: floor.height,
      fontSize: metrics.fontSize,
      roomFontSize: metrics.roomFontSize,
      markerRadius: metrics.markerRadius,
      gap: metrics.gap,
      bleed: metrics.bleed,
    },
    lines,
  );
  const preview = cursor === null ? draft : [...draft, snap(cursor)];
  // The same card the map and the rack draw. It needs the client's index to say
  // anything, so a plan drawn without one shows no card at all.
  const peeked =
    peekedPlace === null || index === undefined
      ? null
      : peekAt(index, connections, peekedPlace.target);
  const showPeek = (event: { target: EventTarget; currentTarget: HTMLElement }) => {
    setPeekedPlace(index === undefined ? null : peekPlaceAt(event, PLAN_NODE));
  };
  const hidePeek = () => {
    setPeekedPlace(null);
  };

  return (
    // The markers and lines inside the SVG are what the card describes; this
    // wrapper only delegates hover and focus for them, so the card can be
    // placed against the drawing's own box. It is not actionable in itself.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover/focus delegation for the focusable markers inside
    <div
      ref={frameRef}
      className={styles['frame']}
      style={frameStyle}
      onMouseOver={showPeek}
      onMouseOut={hidePeek}
      onFocus={showPeek}
      onBlur={hidePeek}
    >
      <svg
        ref={svgRef}
        className={styles['canvas']}
        viewBox={`0 0 ${String(floor.width)} ${String(floor.height)}`}
        style={{ aspectRatio: `${String(floor.width)} / ${String(floor.height)}` }}
        preserveAspectRatio="none"
        role="group"
        aria-label={`${floor.kind === 'site' ? 'Site plan' : 'Floor plan'}: ${floor.name}`}
      >
        {floor.underlayAttachmentId === null ? null : (
          <image
            href={`/api/attachments/${floor.underlayAttachmentId}/file`}
            x="0"
            y="0"
            width={floor.width}
            height={floor.height}
            preserveAspectRatio="none"
          />
        )}
        {lines.length === 0 ? null : (
          <g aria-hidden="true">
            {lines.map((line) => {
              const traced = tracedLineIds.has(line.id);
              const dim = tracedLineIds.size > 0 && !traced;
              const cls = [
                styles['line'],
                styles[line.kind],
                traced ? styles['traced'] : dim ? styles['dim'] : '',
              ]
                .filter((part) => part !== undefined && part !== '')
                .join(' ');
              return (
                <line
                  key={line.id}
                  className={cls}
                  data-line={line.id}
                  data-line-kind={line.kind}
                  {...(nodeData('drop', lineDropId(line)) ?? {})}
                  x1={line.from.x}
                  y1={line.from.y}
                  x2={line.to.x}
                  y2={line.to.y}
                  {...(line.color === null ? {} : { style: lineInk(line.color) })}
                />
              );
            })}
          </g>
        )}
        {shapes.some((shape) => isCameraShape(shape) && shape.fov !== null) ? (
          <g className={styles['fov-layer']} aria-hidden="true">
            {shapes.map((shape) => {
              if (!isCameraShape(shape) || shape.fov === null) {
                return null;
              }
              const origin = shape.points[0];
              const d = origin === undefined ? null : cameraFovPath(origin, shape.fov);
              if (d === null) {
                return null;
              }
              return (
                <path
                  key={shape.id}
                  className={styles['fov-cone']}
                  data-fov-for={shape.id}
                  data-selected={shape.id === selectedId ? '' : undefined}
                  d={d}
                />
              );
            })}
          </g>
        ) : null}
        {shapes.map((shape) => (
          <ShapeView
            key={shape.id}
            shape={shape}
            selected={shape.id === selectedId}
            band={shape.nodeId === null ? undefined : bands.get(shape.nodeId)}
            metrics={metrics}
            label={shape.kind === 'note' ? labels.get(shape.id) : undefined}
            name={names.get(shape.id) ?? ''}
            reachable={selecting}
            onPointerDown={dragShape(shape)}
            onKeyDown={shapeKey(shape)}
          />
        ))}
        {/* Every shape's words, drawn over every shape and line: written inside each shape, a wall or a room drawn
            after a device covered the device's name. Each keeps its shape's
            class, which colors it, and its press, so a press on a name still
            selects and drags what it names; the shape itself carries the name
            a screen reader hears and the keyboard reaches. */}
        <g aria-hidden="true">
          {shapes
            .filter((shape) => shape.kind !== 'note')
            .map((shape) => (
              <g
                key={shape.id}
                className={styles[SHAPE_CLASS[shape.kind]]}
                data-label-for={shape.id}
                data-marker={shape.kind === 'marker' ? (shape.markerKind ?? '') : undefined}
                onPointerDown={dragShape(shape)}
              >
                <PlacedText
                  label={labels.get(shape.id)}
                  fontSize={shape.kind === 'room' ? metrics.roomFontSize : metrics.fontSize}
                  halo={metrics.halo}
                />
              </g>
            ))}
        </g>
        {cornered === null ? null : (
          <Corners
            shape={cornered}
            chosen={corner}
            metrics={metrics}
            onPick={onPickCorner}
            onPointerDown={(index) => dragCorner(cornered, index)}
            onKeyDown={(index, point) => cornerKey(cornered, index, point)}
          />
        )}
        {draft.length === 0 ? null : (
          <g className={styles['draft']} aria-hidden="true">
            <polyline points={pointsAttr(preview)} fill="none" />
            {draft.map((point) => (
              <circle
                key={`${String(point.x)},${String(point.y)}`}
                cx={point.x}
                cy={point.y}
                r={metrics.vertexRadius}
              />
            ))}
          </g>
        )}
        {measure.length === 0 || cursor === null ? null : (
          <line
            className={styles['measure']}
            x1={measure[0]?.x}
            y1={measure[0]?.y}
            x2={cursor.x}
            y2={cursor.y}
          />
        )}
        {drag === null ? null : (
          <g className={styles['draft']} aria-hidden="true">
            {activeTool === 'scale' ? (
              <line
                className={styles['measure']}
                x1={drag[0]?.x}
                y1={drag[0]?.y}
                x2={drag[1]?.x}
                y2={drag[1]?.y}
              />
            ) : isAreaKind(drawKind) ? (
              <polygon points={pointsAttr(drag)} />
            ) : (
              <polyline points={pointsAttr(drag)} fill="none" />
            )}
          </g>
        )}
        {bar === null ? null : (
          <g className={styles['scale-bar']} aria-hidden="true">
            <rect
              x={metrics.barInset}
              y={floor.height - metrics.barInset - metrics.barHeight}
              width={bar.units}
              height={metrics.barHeight}
            />
            <text
              x={metrics.barInset}
              y={floor.height - metrics.barInset - metrics.barHeight - metrics.gap}
              fontSize={metrics.fontSize}
              style={{ strokeWidth: metrics.halo }}
            >
              {bar.label}
            </text>
          </g>
        )}
        {aiming ? (
          <g className={styles['crosshair']} aria-hidden="true">
            <line x1="0" y1={aimPoint.y} x2={floor.width} y2={aimPoint.y} />
            <line x1={aimPoint.x} y1="0" x2={aimPoint.x} y2={floor.height} />
            <circle cx={aimPoint.x} cy={aimPoint.y} r={metrics.vertexRadius} />
          </g>
        ) : null}
        <rect
          ref={surfaceRef}
          className={styles['surface']}
          x="0"
          y="0"
          width={floor.width}
          height={floor.height}
          fill="transparent"
          style={{ pointerEvents: selecting ? 'none' : 'fill' }}
          data-testid="plan-surface"
          {...(selecting
            ? {}
            : {
                // A screen reader hands an application's keys to the page, which
                // the arrow keys need to reach the crosshair.
                role: 'application',
                tabIndex: 0,
                'aria-label': t('plan_canvas.drawing_surface', { tool: tool.label }),
                'aria-describedby': aimHintId,
                onKeyDown: onSurfaceKey,
              })}
          onFocus={() => {
            setAiming(!pressedRef.current);
            pressedRef.current = false;
          }}
          onBlur={() => {
            setAiming(false);
            pressedRef.current = false;
          }}
          onPointerDown={onSurfacePress}
          onPointerMove={(event) => {
            if (drawKind !== null || activeTool === 'scale' || activeTool === 'align') {
              const point = at(event);
              if (point !== null) {
                setCursor(point);
              }
            }
          }}
        />
      </svg>
      {peeked === null || peekedPlace === null ? null : (
        <PeekCard peek={peeked} place={peekedPlace} />
      )}
      {draft.length === 0 ? null : (
        <div className={styles['draft-controls']}>
          <button
            type="button"
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            disabled={drawKind === null || draft.length < MIN_POINTS[drawKind]}
            onClick={(event) => {
              finishDraft();
              keepFocus(event);
            }}
          >
            {t('plan_canvas.finish')} {midSentence(tool.label)}
          </button>
          <button
            type="button"
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            onClick={(event) => {
              cancelDraft();
              keepFocus(event);
            }}
          >
            {t('checklist_steps.cancel')}
          </button>
        </div>
      )}
      {selecting ? null : (
        <div
          className={aiming ? styles['aim'] : surfaces['visually-hidden']}
          // Out of the crosshair's way: at the foot of the plan while it aims near the top.
          data-low={aimPoint.y < floor.height * AIM_NOTE_CLEARANCE ? '' : undefined}
        >
          <span id={aimHintId}>{t('plan_canvas.aim_hint')}</span>
          <span role="status">
            {aiming
              ? t('plan_canvas.aim', {
                  across: percentOf(aimPoint.x, floor.width),
                  down: percentOf(aimPoint.y, floor.height),
                })
              : ''}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * A connection line's own color (its cable type or chosen color), handed to the
 * stylesheet rather than painted inline, so the stylesheet can lift it on a
 * dark ground without changing what the color says. The plan's cable key hands
 * its swatches the same, with the stylesheet's `ink` class.
 */
export function lineInk(color: string): CSSProperties & Record<'--line-color', string> {
  return { '--line-color': color };
}

interface ShapeViewProps {
  readonly shape: PlanShape;
  readonly selected: boolean;
  /** How full the room this outline draws is; undefined draws no band. */
  readonly band?: CapacityBand | undefined;
  /** The marker and word sizes, in plan units at the drawn scale. */
  readonly metrics: PlanMetrics;
  /**
   * A note's words (`layoutPlanLabels`): a note is nothing but its words, so
   * they are drawn in its own group, the thing that is pressed and dragged.
   * Every other shape's words are drawn over the whole plan instead.
   */
  readonly label?: PlacedPlanLabel | null | undefined;
  /** What the shape is called where it cannot be seen. */
  readonly name: string;
  /**
   * The Select tool is chosen, so the shape can be pressed and focused. With a
   * drawing tool the surface lies over every shape, for the keyboard too.
   */
  readonly reachable: boolean;
  readonly onPointerDown: (event: ReactPointerEvent<SVGGElement>) => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<SVGGElement>) => void;
}

/**
 * The style class each shape kind draws with. A markup `line` cannot use its
 * own name: `.line` on this canvas already belongs to the D5 connection lines,
 * so the freehand markup has a class of its own.
 */
const SHAPE_CLASS: Readonly<Record<PlanShapeKind, string>> = {
  room: 'room',
  wall: 'wall',
  marker: 'marker',
  note: 'note',
  line: 'freehand',
  arrow: 'arrow',
  cloud: 'cloud',
};

/**
 * A shape's words where the layout put them: one line, or a wrapped note's
 * lines one under another. Nothing for a shape with no words, or words the
 * layout left off.
 */
function PlacedText({
  label,
  fontSize,
  halo,
}: {
  /**
   * Where the shape's words go (`layoutPlanLabels`): undefined for a shape
   * with none, null for words left off because there was no clear place.
   */
  readonly label: PlacedPlanLabel | null | undefined;
  readonly fontSize: number;
  /** The halo's width, in plan units. */
  readonly halo: number;
}) {
  if (label === null || label === undefined) {
    return null;
  }
  // Each line keyed by where it starts in the text, which no two lines share.
  const rows: { key: string; text: string; first: boolean }[] = [];
  let offset = 0;
  for (const text of label.lines) {
    rows.push({ key: String(offset), text, first: offset === 0 });
    offset += text.length + 1;
  }
  return (
    <text
      x={label.x}
      y={label.y}
      textAnchor={label.anchor}
      fontSize={fontSize}
      style={{ strokeWidth: halo }}
    >
      {rows.length === 1
        ? rows[0]?.text
        : rows.map((row) => (
            <tspan key={row.key} x={label.x} dy={row.first ? 0 : label.lineHeight}>
              {row.text}
            </tspan>
          ))}
    </text>
  );
}

interface CornersProps {
  readonly shape: PlanShape;
  /** The corner the inspector moves: the one in the tab order. */
  readonly chosen: number;
  readonly metrics: PlanMetrics;
  readonly onPick: (corner: number) => void;
  readonly onPointerDown: (corner: number) => (event: ReactPointerEvent<SVGGElement>) => void;
  readonly onKeyDown: (
    corner: number,
    at: PlanPoint,
  ) => (event: ReactKeyboardEvent<SVGGElement>) => void;
}

/**
 * The handles on the selected shape's corners: each drags its corner alone. One
 * of them is in the tab order, however many points a freehand line has; the
 * inspector chooses which.
 */
function Corners({ shape, chosen, metrics, onPick, onPointerDown, onKeyDown }: CornersProps) {
  const message = hasCorners(shape.kind) ? 'plan_canvas.corner_of' : 'plan_canvas.point_of';
  const corners = shape.points.map((point, index) => ({ point, index }));
  return (
    <g className={styles['corners']}>
      {corners.map(({ point, index }) => (
        <g
          key={index}
          role="button"
          tabIndex={index === chosen ? 0 : -1}
          aria-pressed={index === chosen}
          aria-label={t(message, { number: index + 1, total: corners.length })}
          onFocus={() => {
            onPick(index);
          }}
          onPointerDown={onPointerDown(index)}
          onKeyDown={onKeyDown(index, point)}
        >
          <circle className={styles['hit']} cx={point.x} cy={point.y} r={metrics.cornerHitRadius} />
          <circle cx={point.x} cy={point.y} r={metrics.vertexRadius} />
        </g>
      ))}
    </g>
  );
}

/** One drawn shape: a room outline, a wall, a marker, a note, or a markup. */
function ShapeView({
  shape,
  selected,
  band,
  metrics,
  label: placed,
  name,
  reachable,
  onPointerDown,
  onKeyDown,
}: ShapeViewProps) {
  const cls = `${styles[SHAPE_CLASS[shape.kind]] ?? ''} ${selected ? (styles['selected'] ?? '') : ''}`;
  // Every shape is a control in its own right: pressing it selects it into the
  // inspector. Hovering or focusing a marker that stands for a device or a run
  // shows the shared card too; the node data is what the card reads.
  const node = shape.kind === 'marker' ? nodeData(shape.nodeType, shape.nodeId) : null;
  const control = reachable
    ? { tabIndex: 0, role: 'button', 'aria-pressed': selected, onKeyDown }
    : { role: 'img' };
  const common = {
    className: cls,
    'data-shape': shape.id,
    'data-kind': shape.kind,
    // The capacity band the room reads at; the fill comes from the CSS, so the
    // same word means the same color here and on the racks list.
    ...(band === undefined ? {} : { 'data-band': band }),
    ...node,
    ...control,
    'aria-label': name,
    onPointerDown,
  };
  if (shape.kind === 'room') {
    return (
      <g {...common}>
        <polygon points={pointsAttr(shape.points)} />
      </g>
    );
  }
  if (shape.kind === 'wall') {
    return (
      <g {...common}>
        <polyline points={pointsAttr(shape.points)} fill="none" />
      </g>
    );
  }
  // The markups: a freehand line, an arrow with a head on its last point, a
  // revision cloud drawn with a scalloped stroke. Each carries its typed words,
  // if any, so a markup can say what it means.
  if (shape.kind === 'line' || shape.kind === 'arrow') {
    const head = shape.kind === 'arrow' ? arrowHead(shape.points) : null;
    return (
      <g {...common}>
        <polyline points={pointsAttr(shape.points)} fill="none" />
        {head === null ? null : <polyline points={pointsAttr(head)} fill="none" />}
      </g>
    );
  }
  if (shape.kind === 'cloud') {
    return (
      <g {...common}>
        <path d={cloudPath(shape.points)} />
      </g>
    );
  }
  if (shape.kind === 'note') {
    return (
      <g {...common}>
        <PlacedText label={placed} fontSize={metrics.fontSize} halo={metrics.halo} />
      </g>
    );
  }
  const point = shape.points[0] ?? { x: 0, y: 0 };
  const inset = metrics.markerRadius * MARKER_ICON_INSET;
  const iconScale = (metrics.markerRadius * MARKER_ICON_RATIO) / ICON_GRID;
  return (
    <g {...common} data-marker={shape.markerKind ?? ''}>
      {/* The press area: a thumb-sized disc round the ring, drawn but not seen. */}
      <circle className={styles['hit']} cx={point.x} cy={point.y} r={metrics.hitRadius} />
      <circle cx={point.x} cy={point.y} r={metrics.markerRadius} />
      <path
        d={ICON_PATHS[PLAN_MARKER_ICONS[shape.markerKind ?? 'device']]}
        transform={`translate(${String(point.x - inset)} ${String(point.y - inset)}) scale(${String(iconScale)})`}
        fill="none"
      />
    </g>
  );
}
