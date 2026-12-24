// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { identifierSchema } from '../naming.ts';
import { idSchema, nameSchema, timestampSchema } from './common.ts';

export const clientSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** Short path segment; blank only in a cache made before migration 0051. */
  identifier: z._default(z.string(), ''),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /**
   * When a manager archived it: read-only, out of the lists by default, still
   * in search, the export, and the reports. Null when it is not archived;
   * absent in a cache made before migration 0098.
   */
  archivedAt: z.optional(z.nullable(timestampSchema)),
  /** The shown name of the manager who archived it; '' when it is not archived. */
  archivedBy: z.optional(z.string()),
  /**
   * True on the sample client a new account added to look around (migration
   * 0123), removed in one action; false for every client a person made, and
   * absent in a cache made before.
   */
  sample: z.optional(z.boolean()),
});
export type Client = z.infer<typeof clientSchema>;

/**
 * The archived client or property a page sits under, for the banner at the top
 * of it and of every page below: what it is, when, and by whom. The client is
 * named first when both are archived.
 */
export const archivedMarkSchema = z.object({
  type: z.enum(['client', 'property']),
  id: idSchema,
  name: z.string(),
  archivedAt: timestampSchema,
  archivedBy: z.string(),
});
export type ArchivedMark = z.infer<typeof archivedMarkSchema>;

/** Whether a client or a property is archived; a cache from before 0098 is not. */
export function isArchived(row: { readonly archivedAt?: string | null | undefined }): boolean {
  return (row.archivedAt ?? null) !== null;
}

export const clientInputSchema = z.object({
  name: nameSchema,
  identifier: z.optional(identifierSchema),
});
export type ClientInput = z.infer<typeof clientInputSchema>;

export const clientPatchSchema = z.partial(clientInputSchema);
export type ClientPatch = z.infer<typeof clientPatchSchema>;
