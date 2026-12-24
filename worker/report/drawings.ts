// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { portCapacity } from '../../shared/connections.ts';
import { ICON_PATHS, PLAN_MARKER_ICONS } from '../../shared/icons.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import {
  arrowHead,
  cameraFovPath,
  cloudPath,
  formatLength,
  type PlanPoint,
  polylineLength,
  scaleBar,
} from '../../shared/plan-geometry.ts';
import { layoutPlanLabels, type PlacedPlanLabel } from '../../shared/plan-labels.ts';
import {
  layoutNumbering,
  rackLayout,
  rackPositionLabel,
  rackScale,
} from '../../shared/rack-layout.ts';
import { computeDeviceFace, itemsOnFace, portConnectors } from '../../shared/rack-svg.ts';
import { isCameraShape, isMarkupKind } from '../../shared/schemas/plan-floor.ts';
import { escapeHtml } from './escape.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Floor, PlanMarkerKind, PlanShape } from '../../shared/schemas/plan-floor.ts';
import type { RackNumbering } from '../../shared/schemas/rack.ts';

// The report's server-side drawings: a rack as a front elevation, and a floor
// as a scaled plan of its shapes. Both are built from the same geometry the
// screen draws with (shared/rack-layout.ts, shared/plan-geometry.ts) so the
// printed picture and the on-screen one agree. Agent A owns the on-screen
// RackElevation and PlanCanvas; this consumes their shared geometry and never
// edits it.

/**
 * One U of the elevation. At 20 a 1U device's name pressed on the rack line
 * above it and its port strip on the line below; 28 gives the name a band of
 * its own and the strip room under it. A tall rack is held to the printed page
 * by the stylesheet (`.elevation svg` in print).
 */
const ROW_H = 28;
const GUTTER = 30;
const BLOCK_W = 240;
const MARGIN = 8;
const CAPTION_H = 16;
const NAME_INSET = 8;
/** A device's name: its size, and its baseline below the device's top edge. */
const NAME_SIZE = 11;
const NAME_BASELINE = 13;
/** The band at the top of a device its name takes; its face is drawn beneath. */
const NAME_BAND = 16;
/** The space kept between a device's face drawing and its bottom edge. */
const FACE_INSET = 3;
/** Gap between the U scale numbers and the rack frame. */
const SCALE_GAP = 6;
/**
 * The paint, as the report palette's own custom properties (page.ts) with the
 * light value each always was as the fallback: on paper and in a light window
 * the drawing is what it was, and on a dark screen it is dark with the page
 * rather than a white panel in it.
 */
const PAINT = {
  frame: 'var(--line, #c9d0da)',
  fill: 'var(--soft, #f7f8fa)',
  filled: 'var(--fill, #eef1f5)',
  text: 'var(--text, #1c2430)',
  muted: 'var(--muted, #4b5563)',
  /** The accent that names a room outline and a marker, matching the screen. */
  accent: 'var(--link, #1d47b3)',
  accentSoft: 'var(--accent-soft, #e7ecfa)',
} as const;

/** The report paints the same per-device face snapshot as the interactive rack. */
function deviceFaceSvg(item: Item, x: number, y: number, width: number, height: number): string {
  const face = computeDeviceFace(
    portCapacity(item) ?? 0,
    portConnectors(item),
    item.details['templateLayout'],
  );
  const ports = face.ports
    .map(
      (port) =>
        `<rect data-port="${String(port.number)}" x="${String(port.x)}" y="${String(port.y)}" width="${String(port.w)}" height="${String(port.h)}" rx="${port.shape === 'fiber' ? String(port.w / 2) : '1'}" fill="none" stroke="${PAINT.muted}"><title>${escapeHtml(port.name ?? `Port ${String(port.number)}`)}</title></rect>`,
    )
    .join('');
  const texts = (face.texts ?? [])
    .map(
      (text) =>
        `<text x="${String(text.x)}" y="${String(text.y)}" fill="${PAINT.text}" font-size="10">${escapeHtml(text.text)}</text>`,
    )
    .join('');
  const icons = (face.icons ?? [])
    .map((icon) => {
      const path = Object.entries(ICON_PATHS).find(([name]) => name === icon.icon)?.[1];
      return `<g transform="translate(${String(icon.x)} ${String(icon.y)})"><title>${escapeHtml(icon.icon)}</title>${path === undefined ? `<text fill="${PAINT.text}">${escapeHtml(icon.icon)}</text>` : `<path d="${path}" fill="none" stroke="${PAINT.text}" />`}</g>`;
    })
    .join('');
  return `<svg x="${String(x)}" y="${String(y)}" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(face.width)} ${String(face.height)}" preserveAspectRatio="xMinYMid meet">${ports}${texts}${icons}</svg>`;
}

/**
 * The rack `name` (with `units` U and these `items`) as a standalone SVG
 * elevation, or '' when nothing is mounted. The blocks are top to bottom in
 * the order the rack holds them; the U scale is the same one the schedule and
 * the item table read, so a block's label matches its row.
 */
export function rackElevationSvg(
  name: string,
  units: number | null,
  items: readonly Item[],
  /** Which end the rack counts its units from. */
  numbering: RackNumbering = 'bottom',
): string {
  const layout = rackLayout(units, items);
  if (layout.slots.length === 0) {
    return '';
  }
  // A front elevation draws what is on the front face: a rear device may share
  // its units with a front one, so it is not drawn over it, and the caption
  // counts it instead; the item table lists it at its place.
  const front = new Set(
    itemsOnFace(
      layout.slots.map((slot) => slot.item),
      'front',
    ).map((item) => item.id),
  );
  const frontSlots = layout.slots.filter((slot) => front.has(slot.item.id));
  const rearOnly = layout.slots.length - frontSlots.length;
  const scale = rackScale(layout.rows, numbering);
  const shown = layoutNumbering(layout, numbering);
  const gridHeight = layout.rows * ROW_H;
  const width = GUTTER + BLOCK_W + 2 * MARGIN;
  const height = MARGIN + gridHeight + CAPTION_H + MARGIN;
  const blockX = MARGIN + GUTTER;
  // Each U's number on the line of the name of a device that starts in it, so
  // the scale, the name, and the position label at the right read as one row;
  // centered in the row, it sat below the name.
  const scaleMarks = scale
    .map((mark, at) =>
      mark.label === ''
        ? ''
        : `<text x="${String(MARGIN + GUTTER - SCALE_GAP)}" y="${String(MARGIN + at * ROW_H + NAME_BASELINE)}" text-anchor="end" fill="${PAINT.muted}" font-size="9">${escapeHtml(mark.label)}</text>`,
    )
    .join('');
  const rows = Array.from({ length: layout.rows }, (_unused, at) => {
    const y = MARGIN + at * ROW_H;
    return `<line x1="${String(blockX)}" y1="${String(y)}" x2="${String(blockX + BLOCK_W)}" y2="${String(y)}" stroke="${PAINT.frame}" stroke-width="0.5" />`;
  }).join('');
  const blocks = frontSlots
    .map((slot) => {
      const y = MARGIN + (slot.top - 1) * ROW_H;
      const blockH = slot.units * ROW_H;
      const label = ITEM_TYPE_DEFINITIONS[slot.item.type].label;
      const position = rackPositionLabel(slot.position, shown);
      const nameY = String(y + NAME_BASELINE);
      return `<g><rect x="${String(blockX)}" y="${String(y)}" width="${String(BLOCK_W)}" height="${String(blockH)}" fill="${PAINT.filled}" stroke="${PAINT.frame}" /><text x="${String(blockX + NAME_INSET)}" y="${nameY}" fill="${PAINT.text}" font-size="${String(NAME_SIZE)}" font-weight="600">${escapeHtml(slot.item.name)} <tspan fill="${PAINT.muted}" font-weight="400">${escapeHtml(label)}</tspan></text><text x="${String(blockX + BLOCK_W - NAME_INSET)}" y="${nameY}" text-anchor="end" fill="${PAINT.muted}" font-size="9">${escapeHtml(position)}</text>${deviceFaceSvg(slot.item, blockX + NAME_INSET, y + NAME_BAND, BLOCK_W - NAME_INSET * 2, blockH - NAME_BAND - FACE_INSET)}</g>`;
    })
    .join('');
  const note = [
    `${String(layout.used)} of ${String(layout.rows)}U used`,
    ...(layout.unsized === 0 ? [] : [`${String(layout.unsized)} of unknown height, drawn as 1U`]),
    ...(rearOnly === 0 ? [] : [`front face; ${String(rearOnly)} on the back, listed below`]),
  ].join(' · ');
  const caption = `<text x="${String(MARGIN)}" y="${String(MARGIN + gridHeight + CAPTION_H - 2)}" fill="${PAINT.muted}" font-size="10">${escapeHtml(note)}</text>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}" role="img" aria-label="Rack elevation: ${escapeHtml(name)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`,
    `<rect x="${String(blockX)}" y="${String(MARGIN)}" width="${String(BLOCK_W)}" height="${String(gridHeight)}" fill="${PAINT.fill}" stroke="${PAINT.frame}" />`,
    rows,
    scaleMarks,
    blocks,
    caption,
    '</svg>',
  ].join('');
}

/** How the report legend names each marker kind. */
const MARKER_KEY_LABELS: Readonly<Record<PlanMarkerKind, string>> = {
  outlet: 'Outlet',
  camera: 'Camera',
  ap: 'Access point',
  drop: 'Cable run',
  device: 'Device',
  punch: 'Punch pin',
};

/**
 * A label's size in the floor's units: about 10px on a letter page, where a
 * 1600-unit floor prints some 700px wide. It was 26, and at the center of
 * every room and over every marker the names ran into each other.
 */
const FP_LABEL = 23;
/**
 * The size a plan's labels are shown at on a screen, in CSS pixels: about the
 * report's own small print. The report draws a plan at this scale of its own
 * units (`floorPlansSection`) rather than fitting it to the column, which on a
 * phone wrote its names 4px high and in a wide column its key 17px.
 */
const FP_SCREEN_LABEL_PX = 12;
export const FLOOR_PLAN_SCREEN_SCALE = FP_SCREEN_LABEL_PX / FP_LABEL;
/**
 * The key above the plan, in the floor's unit space: its words the size of the
 * plan's own labels (it was 26 to their 23, and read as a heading), a swatch
 * about as tall as those words, and each entry spaced from the end of the one
 * before by the width its words take — the fixed 220-unit columns left "Access
 * point" crowding the next swatch and "Room" alone in a wide gap. A key wider
 * than the plan wraps to another line.
 */
const KEY_TEXT = FP_LABEL;
const KEY_SWATCH = 26;
const KEY_LINE = 44;
const KEY_PAD = 14;
/** The gap between a key swatch and its words, and from its words to the next swatch. */
const KEY_LABEL_GAP = 8;
const KEY_ENTRY_GAP = 40;
/** How wide the key's words run, by the same estimate that errs wide the maps use. */
const KEY_CHAR_EM = 0.6;
/** Where the middle of a line of the key's words sits above its baseline. */
const KEY_MIDDLE_EM = 0.35;
/** The space between a label and what it labels, and in from the plan's edge. */
const FP_LABEL_OFFSET = 10;
/** The halo behind every label, so a name crossing a wall or an outline still reads. */
const FP_HALO = 5;
const FP_MARKER_RADIUS = 20;
const FP_ICON_GRID = 24;
const FP_ICON_RATIO = 1.4;
const FP_ICON_INSET = 0.7;
const FP_SCALE_INSET = 28;
const FP_SCALE_HEIGHT = 10;

/** The "x,y x,y" string an SVG polygon or polyline reads. */
function planPointsAttr(points: readonly PlanPoint[]): string {
  return points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ');
}

/** The text a shape shows: the node it names, or its own typed label. */
function planShapeText(shape: PlanShape): string {
  return shape.nodeName === '' ? shape.label : shape.nodeName;
}

/**
 * The words a shape writes, as the layout reads them: a wall its measured
 * length (none without a scale), a note its own words, anything else the node
 * it names or its typed label — the screen canvas's rules (PlanCanvas).
 */
function planLabelText(shape: PlanShape, floor: Floor): string {
  if (shape.kind === 'wall') {
    return floor.scale === null ? '' : formatLength(polylineLength(shape.points), floor.scale);
  }
  return shape.kind === 'note' ? shape.label : planShapeText(shape);
}

/**
 * One shape's words where the layout put them (`layoutPlanLabels`, the same
 * placement the screen canvas uses): one line, or a wrapped note's lines
 * under each other, on a halo of the plan's ground so a name that crosses a
 * wall or an outline still reads. Nothing for words the layout left off.
 */
function placedTextSvg(label: PlacedPlanLabel | null | undefined, fill: string): string {
  if (label === null || label === undefined) {
    return '';
  }
  const [first = '', ...rest] = label.lines;
  const more = rest
    .map(
      (line) =>
        `<tspan x="${String(label.x)}" dy="${String(label.lineHeight)}">${escapeHtml(line)}</tspan>`,
    )
    .join('');
  return `<text x="${String(label.x)}" y="${String(label.y)}" text-anchor="${label.anchor}" font-size="${String(FP_LABEL)}" fill="${fill}" stroke="${PAINT.fill}" stroke-width="${String(FP_HALO)}" stroke-linejoin="round" paint-order="stroke">${escapeHtml(first)}${more}</text>`;
}

/** Camera field-of-view wedge behind its marker ring on the printed plan. */
function cameraFovSvg(shape: PlanShape): string {
  if (!isCameraShape(shape) || shape.fov === null) {
    return '';
  }
  const origin = shape.points[0];
  if (origin === undefined) {
    return '';
  }
  const path = cameraFovPath(origin, shape.fov);
  if (path === null) {
    return '';
  }
  return `<path data-fov-for="${escapeHtml(shape.id)}" d="${path}" fill="${PAINT.accentSoft}" fill-opacity="0.55" stroke="${PAINT.accent}" stroke-width="1.5" stroke-dasharray="6 4" />`;
}

/** One drawn shape in the report's palette, matching the on-screen canvas, with its words where the layout put them. */
function planShapeSvg(shape: PlanShape, label: PlacedPlanLabel | null | undefined): string {
  if (shape.kind === 'room') {
    return `<polygon points="${planPointsAttr(shape.points)}" fill="${PAINT.accentSoft}" stroke="${PAINT.accent}" stroke-width="2" />${placedTextSvg(label, PAINT.text)}`;
  }
  if (shape.kind === 'wall') {
    return `<polyline points="${planPointsAttr(shape.points)}" fill="none" stroke="${PAINT.text}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />${placedTextSvg(label, PAINT.muted)}`;
  }
  // The markups: a freehand line, an arrow with a head on its last point, a
  // revision cloud with its scalloped stroke. The geometry is the same
  // shared/plan-geometry.ts the screen draws with, so the printed markup and
  // the on-screen one are the same shape.
  if (shape.kind === 'line' || shape.kind === 'arrow') {
    const head = shape.kind === 'arrow' ? arrowHead(shape.points) : null;
    const stroke = `fill="none" stroke="${PAINT.accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"`;
    const barbs = head === null ? '' : `<polyline points="${planPointsAttr(head)}" ${stroke} />`;
    return `<polyline points="${planPointsAttr(shape.points)}" ${stroke} />${barbs}${placedTextSvg(label, PAINT.accent)}`;
  }
  if (shape.kind === 'cloud') {
    return `<path d="${cloudPath(shape.points)}" fill="none" stroke="${PAINT.accent}" stroke-width="3" stroke-linecap="round" />${placedTextSvg(label, PAINT.accent)}`;
  }
  if (shape.kind === 'note') {
    return placedTextSvg(label, PAINT.text);
  }
  const point = shape.points[0] ?? { x: 0, y: 0 };
  return `${markerSvg(point.x, point.y, FP_MARKER_RADIUS, shape.markerKind ?? 'device')}${placedTextSvg(label, PAINT.text)}`;
}

/**
 * A marker of `kind` at (cx, cy): its ring, and the kind's own glyph in it.
 * The plan and its key both draw it, so the key shows an access point, a
 * camera, and a device as the plan does rather than as one empty ring each.
 */
function markerSvg(cx: number, cy: number, radius: number, kind: PlanMarkerKind): string {
  const iconScale = (radius * FP_ICON_RATIO) / FP_ICON_GRID;
  const inset = radius * FP_ICON_INSET;
  const glyph = ICON_PATHS[PLAN_MARKER_ICONS[kind]];
  return `<circle cx="${String(cx)}" cy="${String(cy)}" r="${String(radius)}" fill="${PAINT.fill}" stroke="${PAINT.accent}" stroke-width="2" /><path d="${glyph}" transform="translate(${String(cx - inset)} ${String(cy - inset)}) scale(${String(iconScale)})" fill="none" stroke="${PAINT.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`;
}

/**
 * The layers a drawn floor prints in, base first. Everything that records what
 * is there sits on the `plan` layer; each markup kind gets a layer of its own
 * so a reader — or a later PDF pipeline — can point at "the arrows" or "the
 * clouds" as one thing.
 *
 * This is an SVG grouping, not a PDF optional-content group: HTML print (what
 * worker/report/pdf.ts drives, through Browser Rendering) has no way to declare
 * a PDF layer, so the printed document carries the markups as visually distinct
 * groups that cannot be switched off in a reader.
 */
const PLAN_LAYERS = ['plan', 'note', 'line', 'arrow', 'cloud'] as const;
type PlanLayer = (typeof PLAN_LAYERS)[number];

/** Which printed layer a shape belongs to: its own kind for a markup, else the plan. */
function layerOf(shape: PlanShape): PlanLayer {
  return isMarkupKind(shape.kind) ? shape.kind : 'plan';
}

/** What each layer is called, for the group's key and the reader who opens the file. */
const LAYER_KEYS: Readonly<Record<PlanLayer, string>> = {
  plan: 'Plan',
  note: 'Notes',
  line: 'Freehand lines',
  arrow: 'Arrows',
  cloud: 'Revision clouds',
};

/**
 * Every shape drawn, one `<g data-layer>` per layer that has anything on it,
 * in the order they stack. A layer nothing is drawn on prints no group, so the
 * document never carries an empty layer a reader would have to explain.
 */
function layeredShapesSvg(shapes: readonly PlanShape[], floor: Floor): string {
  // Where every shape's words go, decided once for the whole floor so no two
  // collide: a marker's name beside its marker or left off, a room's at its
  // center or the nearest clear place in it, a note kept inside the sheet.
  const labels = layoutPlanLabels(
    shapes.map((shape) => ({
      id: shape.id,
      kind: shape.kind,
      points: shape.points,
      text: planLabelText(shape, floor),
    })),
    {
      width: floor.width,
      height: floor.height,
      fontSize: FP_LABEL,
      markerRadius: FP_MARKER_RADIUS,
      gap: FP_LABEL_OFFSET,
    },
  );
  return PLAN_LAYERS.map((layer) => {
    const on = shapes.filter((shape) => layerOf(shape) === layer);
    if (on.length === 0) {
      return '';
    }
    const body =
      layer === 'plan'
        ? `${on.map((shape) => cameraFovSvg(shape)).join('')}${on.map((shape) => planShapeSvg(shape, labels.get(shape.id))).join('')}`
        : on.map((shape) => planShapeSvg(shape, labels.get(shape.id))).join('');
    return `<g data-layer="${layer}" aria-label="${escapeHtml(LAYER_KEYS[layer])}">${body}</g>`;
  }).join('');
}

/** The scale bar in the floor's unit space, or '' when the floor has no scale. */
function planScaleBarSvg(floor: Floor): string {
  const bar = scaleBar(floor.scale, floor.width);
  if (bar === null) {
    return '';
  }
  const y = floor.height - FP_SCALE_INSET - FP_SCALE_HEIGHT;
  return `<rect x="${String(FP_SCALE_INSET)}" y="${String(y)}" width="${String(bar.units)}" height="${String(FP_SCALE_HEIGHT)}" fill="${PAINT.text}" /><text x="${String(FP_SCALE_INSET)}" y="${String(y - FP_LABEL_OFFSET)}" font-size="${String(FP_LABEL)}" fill="${PAINT.text}">${escapeHtml(bar.label)}</text>`;
}

/** A legend entry: a swatch drawn at (x, mid) and the name that follows it. */
interface KeyEntry {
  readonly swatch: (x: number, mid: number) => string;
  readonly label: string;
}

const ROOM_SWATCH = (x: number, mid: number): string =>
  `<rect x="${String(x)}" y="${String(mid - KEY_SWATCH / 2)}" width="${String(KEY_SWATCH)}" height="${String(KEY_SWATCH)}" fill="${PAINT.accentSoft}" stroke="${PAINT.accent}" stroke-width="2" />`;

const WALL_SWATCH = (x: number, mid: number): string =>
  `<rect x="${String(x)}" y="${String(mid - 2)}" width="${String(KEY_SWATCH)}" height="4" fill="${PAINT.text}" />`;

const markerSwatch =
  (kind: PlanMarkerKind) =>
  (x: number, mid: number): string =>
    markerSvg(x + KEY_SWATCH / 2, mid, KEY_SWATCH / 2, kind);

const NOTE_SWATCH = (x: number, mid: number): string =>
  `<text x="${String(x)}" y="${String(mid + KEY_TEXT * KEY_MIDDLE_EM)}" font-size="${String(KEY_TEXT)}" fill="${PAINT.muted}">“…”</text>`;

const FOV_SWATCH_ANGLE = 70;
const FOV_SWATCH_HEADING = 90;

const FOV_SWATCH = (x: number, mid: number): string => {
  const d =
    cameraFovPath(
      { x, y: mid },
      { heading: FOV_SWATCH_HEADING, angle: FOV_SWATCH_ANGLE, range: KEY_SWATCH },
    ) ?? '';
  return `<path d="${d}" fill="${PAINT.accentSoft}" fill-opacity="0.7" stroke="${PAINT.accent}" stroke-width="1.5" stroke-dasharray="4 2" />`;
};

/** How far the freehand swatch's wiggle dips below the middle of its row. */
const KEY_WIGGLE_DIP = 6;
/** How many wiggles the freehand swatch fits across its row. */
const KEY_WIGGLES = 3;
/** The wavelength the freehand swatch wiggles over. */
const KEY_SWATCH_THIRD = KEY_SWATCH / KEY_WIGGLES;

/** A swatch per markup layer: the stroke each one is drawn with. */
const MARKUP_SWATCH: Readonly<Record<'line' | 'arrow' | 'cloud', KeyEntry['swatch']>> = {
  line: (x: number, mid: number): string =>
    `<path d="M ${String(x)} ${String(mid + KEY_WIGGLE_DIP)} q ${String(KEY_SWATCH_THIRD)} -16 ${String(KEY_SWATCH / 2)} 0 t ${String(KEY_SWATCH / 2)} -6" fill="none" stroke="${PAINT.accent}" stroke-width="3" />`,
  arrow: (x: number, mid: number): string =>
    `<path d="M ${String(x)} ${String(mid)} h ${String(KEY_SWATCH)} m -8 -6 l 8 6 l -8 6" fill="none" stroke="${PAINT.accent}" stroke-width="3" stroke-linecap="round" />`,
  cloud: (x: number, mid: number): string =>
    `<path d="${cloudPath(
      [
        { x, y: mid - KEY_SWATCH / 2 },
        { x: x + KEY_SWATCH, y: mid - KEY_SWATCH / 2 },
        { x: x + KEY_SWATCH, y: mid + KEY_SWATCH / 2 },
        { x, y: mid + KEY_SWATCH / 2 },
      ],
      KEY_SWATCH / 2,
    )}" fill="none" stroke="${PAINT.accent}" stroke-width="2" />`,
};

/** One key entry where `keyLayout` put it: the swatch, then its name. */
function keyEntrySvg(entry: KeyEntry, x: number, line: number): string {
  const mid = KEY_PAD + line * KEY_LINE + KEY_LINE / 2;
  const text = `<text x="${String(x + KEY_SWATCH + KEY_LABEL_GAP)}" y="${String(mid + KEY_TEXT * KEY_MIDDLE_EM)}" font-size="${String(KEY_TEXT)}" fill="${PAINT.text}">${escapeHtml(entry.label)}</text>`;
  return `${entry.swatch(x, mid)}${text}`;
}

/** Where each key entry starts, and on which line, across a plan `width` wide. */
function keyLayout(
  entries: readonly KeyEntry[],
  width: number,
): { readonly entry: KeyEntry; readonly x: number; readonly line: number }[] {
  let x = MARGIN;
  let line = 0;
  return entries.map((entry) => {
    const span = KEY_SWATCH + KEY_LABEL_GAP + entry.label.length * KEY_TEXT * KEY_CHAR_EM;
    if (x > MARGIN && x + span > width - MARGIN) {
      x = MARGIN;
      line += 1;
    }
    const placed = { entry, x, line };
    x += span + KEY_ENTRY_GAP;
    return placed;
  });
}

/** The key naming every kind of shape the plan drew, and the height of the band it takes. */
function planKeySvg(
  shapes: readonly PlanShape[],
  width: number,
): { readonly svg: string; readonly height: number } {
  const kinds = new Set(shapes.map((shape) => shape.kind));
  const markers = new Set(
    shapes.filter((shape) => shape.kind === 'marker').map((shape) => shape.markerKind ?? 'device'),
  );
  const entries: KeyEntry[] = [];
  if (kinds.has('room')) {
    entries.push({ swatch: ROOM_SWATCH, label: 'Room' });
  }
  if (kinds.has('wall')) {
    entries.push({ swatch: WALL_SWATCH, label: 'Wall' });
  }
  for (const marker of markers) {
    entries.push({ swatch: markerSwatch(marker), label: MARKER_KEY_LABELS[marker] });
  }
  if (shapes.some((shape) => isCameraShape(shape) && shape.fov !== null)) {
    entries.push({ swatch: FOV_SWATCH, label: 'Field of view' });
  }
  if (kinds.has('note')) {
    entries.push({ swatch: NOTE_SWATCH, label: 'Note' });
  }
  // One key entry per markup layer actually drawn, so a reader can tell the
  // arrows from the freehand lines without guessing at the strokes.
  for (const layer of ['line', 'arrow', 'cloud'] as const) {
    if (kinds.has(layer)) {
      entries.push({ swatch: MARKUP_SWATCH[layer], label: LAYER_KEYS[layer] });
    }
  }
  const placed = keyLayout(entries, width);
  const lines = Math.max(0, ...placed.map((entry) => entry.line + 1));
  return {
    svg: placed.map(({ entry, x, line }) => keyEntrySvg(entry, x, line)).join(''),
    height: lines === 0 ? 0 : KEY_PAD * 2 + lines * KEY_LINE,
  };
}

/**
 * One floor drawn as a scaled plan of its shapes for the report: rooms, walls,
 * markers, notes, and the D8 markups in the floor's own unit space, with the
 * scale bar and a small key, in the report's resolved palette. Each markup kind
 * is drawn inside its own `<g data-layer>` group, so the printed sheet carries
 * it as a layer a reader can point at. '' when the floor has nothing drawn, so
 * an untouched floor prints no empty sheet.
 */
export function floorPlanSvg(floor: Floor, shapes: readonly PlanShape[]): string {
  if (shapes.length === 0) {
    return '';
  }
  const key = planKeySvg(shapes, floor.width);
  const height = key.height + floor.height;
  const drawn = layeredShapesSvg(shapes, floor);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(floor.width)}" height="${String(height)}" viewBox="0 0 ${String(floor.width)} ${String(height)}" role="img" aria-label="${floor.kind === 'site' ? 'Site plan' : 'Floor plan'}: ${escapeHtml(floor.name)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`,
    key.svg,
    `<g transform="translate(0 ${String(key.height)})">`,
    `<rect x="0" y="0" width="${String(floor.width)}" height="${String(floor.height)}" fill="${PAINT.fill}" stroke="${PAINT.frame}" />`,
    drawn,
    planScaleBarSvg(floor),
    '</g>',
    '</svg>',
  ].join('');
}
