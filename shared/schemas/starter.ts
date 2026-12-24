// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DEVICE_SET_KEYS,
  PROPERTY_TEMPLATE_KEYS,
  WORK_ORDER_TEMPLATE_KEYS,
} from '../starter-templates.ts';
import { idSchema } from './common.ts';
import { itemSchema } from './item.ts';
import { propertyInputSchema, propertySchema } from './property.ts';

// First run: what the template gallery's actions send, and what the guided path
// reads (GET /api/first-run). The gallery itself is
// shared/starter-templates.ts.

/** POST /api/clients/:id/properties/from-template: the template, and the property's own details. */
export const propertyFromTemplateInputSchema = z.strictObject({
  template: z.enum(PROPERTY_TEMPLATE_KEYS),
  property: propertyInputSchema,
});
export type PropertyFromTemplateInput = z.input<typeof propertyFromTemplateInputSchema>;

/** POST /api/racks/:id/device-sets: which set to add. */
export const deviceSetInputSchema = z.strictObject({ set: z.enum(DEVICE_SET_KEYS) });
export type DeviceSetInput = z.infer<typeof deviceSetInputSchema>;

/** POST /api/properties/:id/work-orders/from-template: which template, and the room its devices go in. */
export const workOrderFromTemplateInputSchema = z.strictObject({
  template: z.enum(WORK_ORDER_TEMPLATE_KEYS),
  roomId: idSchema,
});
export type WorkOrderFromTemplateInput = z.infer<typeof workOrderFromTemplateInputSchema>;

/**
 * The guided path to a first documented site (meant to take a new account under
 * ten minutes, report or share link included), read from what exists. The
 * sample client counts for none of it.
 */
export const firstRunSchema = z.object({
  /** The sample client and its clinic while it is there, else null. */
  sample: z.nullable(z.object({ clientId: idSchema, propertyId: z.nullable(idSchema) })),
  steps: z.object({
    client: z.boolean(),
    property: z.boolean(),
    devices: z.boolean(),
    runs: z.boolean(),
    /** A share link made for a property: the site handed to someone. */
    shared: z.boolean(),
  }),
  /** The first real client and property, for the steps to link to; null before each exists. */
  clientId: z.nullable(idSchema),
  propertyId: z.nullable(idSchema),
});
export type FirstRun = z.infer<typeof firstRunSchema>;

export const sampleClientCreatedSchema = z.object({
  clientId: idSchema,
  propertyId: idSchema,
});
export type SampleClientCreated = z.infer<typeof sampleClientCreatedSchema>;

/** What a property made from a template answers: the property, and the checklist it made. */
export const templatedPropertySchema = z.object({
  property: propertySchema,
  checklistId: idSchema,
});
/** What adding a device set answers: the devices, in rack order. */
export const deviceSetAddedSchema = z.object({ items: z.array(itemSchema) });
