// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  type TopologyViewInput,
  topologyViewInputSchema,
  topologyViewPatchSchema,
} from '../../shared/schemas/topology-view.ts';
import { walkProperties } from '../../shared/tree.ts';
import { getClient } from '../db/clients.ts';
import { createView, deleteView, getView, listViews, updateView } from '../db/topology-views.ts';
import { clientTree } from '../db/tree.ts';
import { invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import type { AppEnv } from '../app-env.ts';

// Saved topology views, scoped to a client:
//   GET    /api/clients/:id/views   every view of the client, by name
//   POST   /api/clients/:id/views   save one (its property and rooms must be the client's)
//   PATCH  /api/views/:id
//   DELETE /api/views/:id
// Views are not part of the map itself, so they leave no change-history rows.

export const topologyViewRoutes = new Hono<AppEnv>();

/** The property and rooms a view names must belong to the client; names are unique per client. */
async function assertViewFits(
  db: D1Database,
  clientId: string,
  view: TopologyViewInput,
  ownId: string | null,
): Promise<void> {
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    throw notFound('Client');
  }
  if (
    view.propertyId !== null &&
    !tree.properties.some((entry) => entry.property.id === view.propertyId)
  ) {
    throw invalid('The property is not one of this client’s');
  }
  const roomIds = new Set<string>();
  walkProperties(tree.properties, (room) => {
    roomIds.add(room.room.id);
  });
  if (view.roomIds.some((roomId) => !roomIds.has(roomId))) {
    throw invalid('A room is not one of this client’s');
  }
  const views = await listViews(db, clientId);
  const taken = views.find(
    (other) => other.id !== ownId && other.name.toLowerCase() === view.name.toLowerCase(),
  );
  if (taken !== undefined) {
    throw invalid(`A view named “${taken.name}” already exists`);
  }
}

topologyViewRoutes.get('/clients/:id/views', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ views: await listViews(c.env.DB, id) });
});

topologyViewRoutes.post('/clients/:id/views', async (c) => {
  const id = c.req.param('id');
  const input = await parseJsonBody(c, topologyViewInputSchema);
  await assertViewFits(c.env.DB, id, input, null);
  return c.json({ view: await createView(c.env.DB, id, input) }, HTTP_STATUS.CREATED);
});

topologyViewRoutes.patch('/views/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, topologyViewPatchSchema);
  const existing = await getView(c.env.DB, id);
  if (existing === null) {
    throw notFound('View');
  }
  const merged: TopologyViewInput = {
    name: patch.name ?? existing.name,
    propertyId: patch.propertyId === undefined ? existing.propertyId : patch.propertyId,
    roomIds: patch.roomIds ?? existing.roomIds,
    media: patch.media ?? existing.media,
    passthrough: patch.passthrough ?? existing.passthrough,
    runStates: patch.runStates ?? existing.runStates,
    positions: patch.positions ?? existing.positions,
  };
  await assertViewFits(c.env.DB, existing.clientId, merged, id);
  return c.json({ view: await updateView(c.env.DB, id, patch) });
});

topologyViewRoutes.delete('/views/:id', async (c) => {
  if (!(await deleteView(c.env.DB, c.req.param('id')))) {
    throw notFound('View');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
