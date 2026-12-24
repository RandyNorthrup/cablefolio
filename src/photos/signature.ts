// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  SIGNATURE_HEIGHT_PX,
  SIGNATURE_INK_COLOUR,
  SIGNATURE_PAPER_COLOUR,
  SIGNATURE_STROKE_RATIO,
  SIGNATURE_WIDTH_PX,
} from '../constants.ts';
import { type DrawCommand, drawCommands, type Point } from './annotate.ts';
import type { Size } from './prepare.ts';

// A customer's signature drawn with a finger or a mouse. The pad keeps each
// stroke as the points the pointer passed through, in normalized coordinates
// (0–1 of the pad's width and height) like a photo's marks, so the same strokes
// draw the same signature on the pad as it is laid out on screen and on the
// stored image at its own size. The drawing itself is the photo annotator's
// polyline command, drawn with dark ink on white paper.

/** One continuous stroke: every point the pointer passed through between down and up. */
export type Stroke = readonly Point[];

/** The stored signature's pixel size: three times as wide as it is tall. */
export const SIGNATURE_SIZE: Size = { width: SIGNATURE_WIDTH_PX, height: SIGNATURE_HEIGHT_PX };

/** Whether anything has been drawn: a signature is at least one stroke that went somewhere. */
export function hasInk(strokes: readonly Stroke[]): boolean {
  return strokes.some((stroke) => stroke.length > 1);
}

/**
 * The strokes as polyline commands for a pad or an image of this size. A
 * stroke of one point (a tap) draws nothing: a dot is not a signature, and
 * `hasInk` does not count it. Pure, so the geometry is tested without a
 * canvas; drawCommands puts it on one.
 */
export function signatureCommands(strokes: readonly Stroke[], size: Size): DrawCommand[] {
  const pen = { width: size.height * SIGNATURE_STROKE_RATIO, colour: SIGNATURE_INK_COLOUR };
  return strokes
    .filter((stroke) => stroke.length > 1)
    .map((stroke) => ({
      op: 'polyline',
      points: stroke.map((point) => ({ x: point.x * size.width, y: point.y * size.height })),
      pen,
    }));
}

/** Paper, then ink: what the pad shows and what the stored image holds. */
export function paintSignature(
  context: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  size: Size,
): void {
  context.fillStyle = SIGNATURE_PAPER_COLOUR;
  context.fillRect(0, 0, size.width, size.height);
  drawCommands(context, signatureCommands(strokes, size));
}

/** The canvas's picture as a PNG, or null when the browser cannot encode one. */
export async function signaturePng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return await new Promise((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob);
    }, 'image/png');
  });
}
