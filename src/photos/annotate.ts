// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ANNOTATION_ARROW_HEAD_ANGLE,
  ANNOTATION_ARROW_HEAD_RATIO,
  ANNOTATION_COLOUR,
  ANNOTATION_FONT_RATIO,
  ANNOTATION_FONT_STACK,
  ANNOTATION_HALO_COLOUR,
  ANNOTATION_HALO_RATIO,
  ANNOTATION_MIN_DRAG,
  ANNOTATION_STROKE_RATIO,
  PHOTO_DEFAULT_SPAN,
} from '../constants.ts';
import type { Size } from './prepare.ts';

// Marks a technician draws on a photo: an arrow at the port, a box round
// the damage, a word of text. They are burned into the JPEG that is
// uploaded rather than kept as a layer, because the report, the PDF, and
// anyone the photo is sent to must all see the same picture.
//
// Shapes are held in normalized coordinates (0–1 of the image's width and
// height), so the same list draws correctly at the stored size and again at
// the thumbnail's, and the stroke widths and font size scale with the
// image instead of vanishing on the small one. Every mark is drawn twice:
// a wide dark halo first, the bright stroke over it, so it reads on a white
// wall plate and on a black rack alike.

/** A point on the photo: 0–1 of its width and height. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export const ANNOTATION_TOOLS = ['arrow', 'rectangle', 'text'] as const;
export type AnnotationTool = (typeof ANNOTATION_TOOLS)[number];

export interface ArrowAnnotation {
  readonly tool: 'arrow';
  readonly from: Point;
  readonly to: Point;
}

export interface RectangleAnnotation {
  readonly tool: 'rectangle';
  readonly from: Point;
  readonly to: Point;
}

export interface TextAnnotation {
  readonly tool: 'text';
  readonly at: Point;
  readonly text: string;
}

export type Annotation = ArrowAnnotation | RectangleAnnotation | TextAnnotation;

/** Width and color of one pass of a mark: the halo, then the stroke over it. */
interface Pen {
  readonly width: number;
  readonly colour: string;
}

export type DrawCommand =
  | { readonly op: 'polyline'; readonly points: readonly Point[]; readonly pen: Pen }
  | {
      readonly op: 'rectangle';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly pen: Pen;
    }
  | {
      readonly op: 'text';
      readonly text: string;
      readonly x: number;
      readonly y: number;
      readonly font: string;
      /** The halo pass strokes the glyphs; the second pass fills them. */
      readonly pen: Pen | null;
      readonly fill: string | null;
    };

/** A fraction of an edge, clamped to the picture: a drag off the edge stops at it. */
function within(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Where a pointer sits on the picture, as 0–1 of each edge of `rect`. */
export function normalisedPoint(rect: DOMRect, clientX: number, clientY: number): Point {
  return {
    x: rect.width === 0 ? 0 : within((clientX - rect.left) / rect.width),
    y: rect.height === 0 ? 0 : within((clientY - rect.top) / rect.height),
  };
}

/** Whether a gesture moved far enough to be a mark rather than a tap. */
export function isDrag(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= ANNOTATION_MIN_DRAG;
}

const CENTER = 0.5;

/**
 * Default centered annotation placed without pointer dragging (WCAG 2.2 SC 2.5.7).
 * Returns null for the text tool when no text has been entered.
 */
export function defaultAnnotation(tool: AnnotationTool, text: string): Annotation | null {
  const half = PHOTO_DEFAULT_SPAN / 2;
  if (tool === 'text') {
    const trimmed = text.trim();
    return trimmed === '' ? null : { tool: 'text', at: { x: CENTER, y: CENTER }, text: trimmed };
  }
  const from = { x: within(CENTER - half), y: within(CENTER - half) };
  const to = { x: within(CENTER + half), y: within(CENTER + half) };
  return tool === 'arrow' ? { tool: 'arrow', from, to } : { tool: 'rectangle', from, to };
}

/**
 * Move a photo annotation by normalized `(dx, dy)`, clamping the delta to
 * `[0, 1]` from the mark's bounding box so arrows and rectangles keep their
 * size when nudged against an edge.
 */
export function nudgeAnnotation(shape: Annotation, dx: number, dy: number): Annotation {
  if (shape.tool === 'text') {
    return { ...shape, at: { x: within(shape.at.x + dx), y: within(shape.at.y + dy) } };
  }
  const minX = Math.min(shape.from.x, shape.to.x);
  const maxX = Math.max(shape.from.x, shape.to.x);
  const minY = Math.min(shape.from.y, shape.to.y);
  const maxY = Math.max(shape.from.y, shape.to.y);
  const shiftX = Math.min(1 - maxX, Math.max(-minX, dx));
  const shiftY = Math.min(1 - maxY, Math.max(-minY, dy));
  const shift = (point: Point): Point => ({
    x: within(point.x + shiftX),
    y: within(point.y + shiftY),
  });
  return { ...shape, from: shift(shape.from), to: shift(shape.to) };
}

/**
 * Resize a mark by moving the end it was dragged to: an arrow's point, or a
 * box's far corner. A word has no size of its own, and a step that would leave
 * too small a mark to see changes nothing.
 */
export function stretchAnnotation(shape: Annotation, dx: number, dy: number): Annotation {
  if (shape.tool === 'text') {
    return shape;
  }
  const to = { x: within(shape.to.x + dx), y: within(shape.to.y + dy) };
  return isDrag(shape.from, to) ? { ...shape, to } : shape;
}

/** The scale every mark is drawn against: the image's longest edge. */
function edgeOf(size: Size): number {
  return Math.max(size.width, size.height);
}

/** The halo pen and the stroke pen for a mark on an image of this size. */
function pens(size: Size): readonly Pen[] {
  const edge = edgeOf(size);
  return [
    { width: edge * ANNOTATION_HALO_RATIO, colour: ANNOTATION_HALO_COLOUR },
    { width: edge * ANNOTATION_STROKE_RATIO, colour: ANNOTATION_COLOUR },
  ];
}

/** Shaft and both barbs as one open path, in pixels for an image of this size. */
function arrowPath(shape: ArrowAnnotation, size: Size): Point[] {
  const from = { x: shape.from.x * size.width, y: shape.from.y * size.height };
  const to = { x: shape.to.x * size.width, y: shape.to.y * size.height };
  const heading = Math.atan2(to.y - from.y, to.x - from.x);
  const head = edgeOf(size) * ANNOTATION_ARROW_HEAD_RATIO;
  const barb = (turn: number): Point => ({
    x: to.x - head * Math.cos(heading + turn),
    y: to.y - head * Math.sin(heading + turn),
  });
  // Out to the head, back for the first barb, out again for the second, so
  // the whole arrow is one stroke and the joins stay round.
  return [from, to, barb(ANNOTATION_ARROW_HEAD_ANGLE), to, barb(-ANNOTATION_ARROW_HEAD_ANGLE)];
}

/** One shape's commands: the halo pass, then the stroke pass. */
function commandsFor(shape: Annotation, size: Size): DrawCommand[] {
  const [halo, stroke] = pens(size);
  if (halo === undefined || stroke === undefined) {
    throw new Error('An annotation needs a halo pen and a stroke pen');
  }
  if (shape.tool === 'arrow') {
    const points = arrowPath(shape, size);
    return [halo, stroke].map((pen) => ({ op: 'polyline', points, pen }));
  }
  if (shape.tool === 'rectangle') {
    const x = Math.min(shape.from.x, shape.to.x) * size.width;
    const y = Math.min(shape.from.y, shape.to.y) * size.height;
    const width = Math.abs(shape.to.x - shape.from.x) * size.width;
    const height = Math.abs(shape.to.y - shape.from.y) * size.height;
    return [halo, stroke].map((pen) => ({ op: 'rectangle', x, y, width, height, pen }));
  }
  const font = `${String(Math.round(edgeOf(size) * ANNOTATION_FONT_RATIO))}px ${ANNOTATION_FONT_STACK}`;
  const placed = {
    x: shape.at.x * size.width,
    y: shape.at.y * size.height,
    font,
    text: shape.text,
  };
  return [
    { op: 'text', ...placed, pen: halo, fill: null },
    { op: 'text', ...placed, pen: null, fill: ANNOTATION_COLOUR },
  ];
}

/**
 * Every mark as flat drawing commands for an image of this size. Pure, so
 * the geometry can be asserted without a canvas; drawCommands puts them on
 * one.
 */
export function annotationCommands(
  shapes: readonly Annotation[],
  size: Size,
): readonly DrawCommand[] {
  return shapes.flatMap((shape) => commandsFor(shape, size));
}

/** Apply a command list to a 2D context, leaving its settings as they were. */
export function drawCommands(
  context: CanvasRenderingContext2D,
  commands: readonly DrawCommand[],
): void {
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.textBaseline = 'top';
  for (const command of commands) {
    if (command.op === 'polyline') {
      context.beginPath();
      for (const [index, point] of command.points.entries()) {
        if (index === 0) {
          context.moveTo(point.x, point.y);
        } else {
          context.lineTo(point.x, point.y);
        }
      }
      context.lineWidth = command.pen.width;
      context.strokeStyle = command.pen.colour;
      context.stroke();
    } else if (command.op === 'rectangle') {
      context.lineWidth = command.pen.width;
      context.strokeStyle = command.pen.colour;
      context.strokeRect(command.x, command.y, command.width, command.height);
    } else {
      context.font = command.font;
      if (command.pen !== null) {
        context.lineWidth = command.pen.width;
        context.strokeStyle = command.pen.colour;
        context.strokeText(command.text, command.x, command.y);
      }
      if (command.fill !== null) {
        context.fillStyle = command.fill;
        context.fillText(command.text, command.x, command.y);
      }
    }
  }
  context.restore();
}

/**
 * The `annotate` hook preparePhoto takes: burns this list into whichever
 * canvas it is encoding, so the stored image and its thumbnail carry the
 * same marks.
 */
export function burnIn(shapes: readonly Annotation[]) {
  return (context: CanvasRenderingContext2D, size: Size): void => {
    drawCommands(context, annotationCommands(shapes, size));
  };
}
