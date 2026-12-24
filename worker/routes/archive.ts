// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { canArchive } from '../../shared/roles.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { getClient, setClientArchived } from '../db/clients.ts';
import { getProperty, setPropertyArchived } from '../db/properties.ts';
import { nowIso } from '../db/time.ts';
import { assertWritableAt } from '../http/archive-guard.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { clientOrPropertyFromParams, logChange } from './history.ts';
import type { AppEnv } from '../app-env.ts';

// Archiving a client or a property:
//   POST /api/{clients|properties}/:id/archive     → { client } or { property }
//   POST /api/{clients|properties}/:id/unarchive   → the same
// A manager's decision (shared/roles.ts canArchive), each one history row
// on the node. Archiving makes everything under the node read-only (the
// guard in worker/http/archive-guard.ts refuses every write beneath it) and
// takes it out of the lists, the attention rows, and the Resources tables
// unless "Show archived" is on; it stays in search, the export, and its
// reports. A property under an archived client is read-only with it, so it
// is neither archived nor unarchived on its own until the client is back.
// Asking for the state a node is already in changes nothing and records
// nothing, so a replayed request is harmless.

export const archiveRoutes = new Hono<AppEnv>();

const actionSchema = z.enum(['archive', 'unarchive']);

archiveRoutes.post('/:kind{clients|properties}/:id/:action{archive|unarchive}', async (c) => {
  const user = c.get('user');
  if (!canArchive(user.role)) {
    throw forbidden('Only an admin or the owner can archive or unarchive a client or property');
  }
  const archiving = z.parse(actionSchema, c.req.param('action')) === 'archive';
  const node = await clientOrPropertyFromParams(c);
  if (node.type === 'property') {
    await assertWritableAt(c.env.DB, { clientId: node.clientId, propertyId: null });
  }
  const current =
    node.type === 'client'
      ? await getClient(c.env.DB, node.id)
      : await getProperty(c.env.DB, node.id);
  if (current === null) {
    throw notFound(node.type === 'client' ? 'Client' : 'Property');
  }
  let row = current;
  if (isArchived(current) !== archiving) {
    const at = archiving ? nowIso() : null;
    const by = shownName(user);
    const changed =
      node.type === 'client'
        ? await setClientArchived(c.env.DB, node.id, at, by)
        : await setPropertyArchived(c.env.DB, node.id, at, by);
    if (changed === null) {
      throw notFound(node.type === 'client' ? 'Client' : 'Property');
    }
    row = changed;
    await logChange(c, {
      action: archiving ? 'archived' : 'unarchived',
      type: node.type,
      id: node.id,
      path: node.path,
      summary: archiving ? 'Archived: read-only, out of the lists' : 'Unarchived',
    });
  }
  return c.json(node.type === 'client' ? { client: row } : { property: row });
});
