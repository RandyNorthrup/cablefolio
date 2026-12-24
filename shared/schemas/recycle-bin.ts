// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema, nodeTypeSchema, pathSchema, timestampSchema } from './common.ts';

// The recycle bin: what a delete took away, kept for a while and put back on
// request.
//   GET    /api/recycle-bin              the entries an account can see, newest first
//   POST   /api/recycle-bin/:id/restore  put the node and everything it took with it back
//   DELETE /api/recycle-bin/:id          purge it now (a manager)
//   POST   /api/changes/:id/revert       roll an edit back to the values before it

export const recycleBinParentSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
});

export const recycleBinEntrySchema = z.object({
  id: idSchema,
  nodeType: nodeTypeSchema,
  nodeId: idSchema,
  nodeName: z.string(),
  /** From the client down to the node, as it stood when deleted. */
  path: pathSchema,
  clientId: idSchema,
  /** Where it hung; null for a client. Restore needs this node to be there. */
  parent: z.nullable(recycleBinParentSchema),
  deletedAt: timestampSchema,
  deletedBy: z.nullable(idSchema),
  deletedByUsername: z.string(),
  /**
   * The deleting account's display name as it is now ('' when none, or the
   * account is gone): name the person with `shownName`. Defaulted so a reply
   * kept from before it existed still reads.
   */
  deletedByDisplayName: z._default(z.string(), ''),
  expiresAt: timestampSchema,
  /** "3 rooms, 12 devices", as the delete's history row said it. */
  summary: z.string(),
  /** How many table rows went with it. */
  rows: z.int(),
});
export type RecycleBinEntry = z.infer<typeof recycleBinEntrySchema>;

export const recycleBinListSchema = z.object({ entries: z.array(recycleBinEntrySchema) });

/** Rows a restore had to leave out because something they pointed at is gone, by what they were. */
export const restoreLeftOutSchema = z.object({ what: z.string(), count: z.int() });
export type RestoreLeftOut = z.infer<typeof restoreLeftOutSchema>;

export const restoreResultSchema = z.object({
  /** The node's path once it is back. */
  path: pathSchema,
  restored: z.int(),
  leftOut: z.array(restoreLeftOutSchema),
});
export type RestoreResult = z.infer<typeof restoreResultSchema>;

/** What reverting an edit did: the node's path and the fields put back. */
export const revertResultSchema = z.object({
  path: pathSchema,
  fields: z.array(z.string()),
});
export type RevertResult = z.infer<typeof revertResultSchema>;
