// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { propertySchema } from './property.ts';

// GET /api/map/properties: every property across every client, with the
// client's name beside it, for the property map page's list.

export const mapPropertySchema = z.object({
  ...propertySchema.shape,
  clientName: z.string(),
});
export type MapProperty = z.infer<typeof mapPropertySchema>;

export const mapPropertiesSchema = z.object({ properties: z.array(mapPropertySchema) });
