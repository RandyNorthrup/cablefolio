// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema, nodeTypeSchema } from './common.ts';
import { responsiblePersonSchema } from './responsibility.ts';
import { tagSchema } from './tag.ts';

export const nodeAnnotationSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  tags: z.array(tagSchema),
  responsible: z.nullable(responsiblePersonSchema),
});
export type NodeAnnotation = z.infer<typeof nodeAnnotationSchema>;
export const annotationIndexSchema = z.object({ nodes: z.array(nodeAnnotationSchema) });

export const locationCardSchema = z.object({
  type: z.enum(['client', 'property']),
  id: idSchema,
  name: z.string(),
  address: z.string(),
  floors: z.int(),
  rooms: z.int(),
  devices: z.int(),
  hasNotes: z.boolean(),
});
export type LocationCard = z.infer<typeof locationCardSchema>;
export const locationCardsSchema = z.object({ locations: z.array(locationCardSchema) });
