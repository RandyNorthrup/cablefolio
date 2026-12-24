// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  cableTypeSchema,
  dropColorSchema,
  dropStatusSchema,
  lengthUnitSchema,
  terminationTypeSchema,
} from '../cable.ts';
import {
  DROP_BATCH_COUNTER,
  DROP_BATCH_MAX,
  DROP_BATCH_PADDING_MAX,
  DROP_BATCH_PORT,
  NAME_MAX_LENGTH,
} from '../constants.ts';
import { dropOriginSchema } from './cable-drop.ts';

// Runs from a pattern (POST /api/rooms/:id/drops/batch): one body makes
// `count` drops whose labels follow `pattern`, with "{n}" counting from
// `start` and "{port}" following the panel port the run lands on. The
// fields every run shares are given once; length, far end, and free text
// are left for each run's own page.

/** Whether the pattern has something that changes from run to run. */
export function hasCounter(pattern: string): boolean {
  return pattern.includes(DROP_BATCH_COUNTER) || pattern.includes(DROP_BATCH_PORT);
}

export const dropBatchInputSchema = z.object({
  pattern: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Required'),
      z.maxLength(NAME_MAX_LENGTH),
      z.refine(hasCounter, `Use ${DROP_BATCH_COUNTER} or ${DROP_BATCH_PORT} in the pattern`),
    ),
  start: z._default(z.int().check(z.gte(1)), 1),
  count: z.int().check(z.gte(1), z.lte(DROP_BATCH_MAX)),
  padding: z._default(z.int().check(z.gte(0), z.lte(DROP_BATCH_PADDING_MAX)), 0),
  cableType: cableTypeSchema,
  terminationType: terminationTypeSchema,
  lengthUnit: lengthUnitSchema,
  /** Where every run comes from; with a port, each run lands one port further along. */
  fromNode: z._default(z.nullable(dropOriginSchema), null),
  color: z._default(z.nullable(dropColorSchema), null),
  status: z._default(dropStatusSchema, 'active'),
});
export type DropBatchInput = z.infer<typeof dropBatchInputSchema>;
