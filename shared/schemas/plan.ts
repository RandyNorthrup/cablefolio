// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { IMAGE_CONTENT_TYPE_PREFIX } from '../constants.ts';
import { idSchema, pathSchema, timestampSchema } from './common.ts';
import type { Attachment } from './attachment.ts';

// A pin on a floor plan: one node of the map at a position on a plan image.
// The plan is an attachment of kind 'plan' whose content type is an image
// (shared/schemas/attachment.ts); the position is a pair of fractions of
// the image's own width and height, never pixels, so the same pin lands in
// the same place on a phone column, a desktop panel, and a printed report.
//
// Only the things a technician stands in front of can be pinned: a device,
// a rack, or a cable run. Rooms and properties are not pinned because they
// are what a plan is *of*, and the Worker refuses a pin whose node does not
// lie under the node the plan hangs off (worker/routes/plans.ts).

/** What a pin can point at. Rooms and properties are the plan's own subject, not a pin. */
export const PLAN_PIN_NODE_TYPES = ['item', 'rack', 'drop'] as const;
export type PlanPinNodeType = (typeof PLAN_PIN_NODE_TYPES)[number];
export const planPinNodeTypeSchema = z.enum(PLAN_PIN_NODE_TYPES);

/** Fractions as a CSS or SVG percentage; 100 % is the far edge of the image. */
const PERCENT = 100;

/**
 * One axis of a pin's position: a fraction of the image's width or height,
 * 0 at the left or top edge and 1 at the right or bottom one. Anything
 * outside that, and anything that is not a finite number, is a 400.
 */
export const planPinFractionSchema = z
  .number()
  .check(z.gte(0, 'A pin sits between 0 and 1'), z.lte(1, 'A pin sits between 0 and 1'));

export const planPinSchema = z.object({
  id: idSchema,
  /** The plan image the pin is on. */
  attachmentId: idSchema,
  nodeType: planPinNodeTypeSchema,
  nodeId: idSchema,
  x: planPinFractionSchema,
  y: planPinFractionSchema,
  /** The pinned node's name, as it reads right now. */
  name: z.string(),
  /** From the client down to the pinned node itself. */
  path: pathSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type PlanPin = z.infer<typeof planPinSchema>;

/** PUT /api/attachments/:id/pins/:nodeType/:nodeId: where the pin goes. */
export const planPinInputSchema = z.strictObject({
  x: planPinFractionSchema,
  y: planPinFractionSchema,
});
export type PlanPinInput = z.infer<typeof planPinInputSchema>;

export const planPinListSchema = z.object({ pins: z.array(planPinSchema) });
export const planPinEnvelopeSchema = z.object({ pin: planPinSchema });

/**
 * Is this file a floor plan the app can draw pins on? A plan that is a PDF
 * is still a file on the node; it is simply not something an `<img>` shows,
 * so it carries no pins.
 */
export function isPlanImage(attachment: Pick<Attachment, 'kind' | 'contentType'>): boolean {
  return attachment.kind === 'plan' && attachment.contentType.startsWith(IMAGE_CONTENT_TYPE_PREFIX);
}

/**
 * Is this file a PDF floor plan the sheet picker can rasterize into an underlay
 * image? Keeping this separate from `isPlanImage` keeps raw PDFs out of `<img>`
 * tags while letting technicians pick sheets from plan PDFs already uploaded to
 * the property.
 */
export function isPlanPdf(attachment: Pick<Attachment, 'kind' | 'contentType'>): boolean {
  return attachment.kind === 'plan' && attachment.contentType === 'application/pdf';
}

/** A fraction as a CSS or SVG percentage: 0.42 → "42%". */
export function planPinPercent(fraction: number): string {
  return `${String(fraction * PERCENT)}%`;
}

/** A fraction pulled back inside the image after a drag or a keyboard nudge. */
export function clampFraction(fraction: number): number {
  return Math.min(1, Math.max(0, fraction));
}
