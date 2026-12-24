// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema } from './common.ts';

export const responsibilityInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('contact'), id: idSchema }),
  z.strictObject({ kind: z.literal('account'), id: idSchema }),
]);
export type ResponsibilityInput = z.infer<typeof responsibilityInputSchema>;

export const responsiblePersonSchema = z.object({
  kind: z.enum(['contact', 'account']),
  id: idSchema,
  name: z.string(),
});
export type ResponsiblePerson = z.infer<typeof responsiblePersonSchema>;
export const responsibilitySchema = z.object({ responsible: z.nullable(responsiblePersonSchema) });
export const responsibleChoicesSchema = z.object({ people: z.array(responsiblePersonSchema) });
