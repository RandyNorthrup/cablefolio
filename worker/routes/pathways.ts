// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { pathwayInputSchema, pathwayPatchSchema } from '../../shared/schemas/pathway.ts';
import { getDrop } from '../db/cable-drops.ts';
import { organizationOfProperty } from '../db/clients.ts';
import { propertyIdOf } from '../db/paths.ts';
import {
  addRunToPathway,
  createPathway,
  deletePathway,
  getPathway,
  getPathwayView,
  listPathwaysByProperty,
  removeRunFromPathway,
  updatePathway,
} from '../db/pathways.ts';
import { getProperty } from '../db/properties.ts';
import { invalid, notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, setEtag } from '../http/preconditions.ts';
import { parseJsonBody } from '../http/validate.ts';
import type { AppEnv } from '../app-env.ts';

// Pathways: conduits, trays, and the rest, kept per property, with the runs
// threaded through them. A pathway is not a tree node, so it is addressed under
// its property for the list and by its own id for the detail; a run may be
// added to a pathway only if it sits in the same property, so a pathway's fill
// is always of one property's own cable.

export const pathwayRoutes = new Hono<AppEnv>();

const runBodySchema = z.object({ dropId: idSchema });

pathwayRoutes.get('/properties/:id/pathways', async (c) => {
  const propertyId = c.req.param('id');
  if ((await getProperty(c.env.DB, propertyId)) === null) {
    throw notFound('Property');
  }
  return c.json({ pathways: await listPathwaysByProperty(c.env.DB, propertyId) });
});

pathwayRoutes.post('/properties/:id/pathways', async (c) => {
  const propertyId = c.req.param('id');
  if ((await getProperty(c.env.DB, propertyId)) === null) {
    throw notFound('Property');
  }
  const input = await parseJsonBody(c, pathwayInputSchema);
  const pathway = await createPathway(c.env.DB, propertyId, input);
  return c.json({ pathway }, HTTP_STATUS.CREATED);
});

pathwayRoutes.get('/pathways/:id', async (c) => {
  const pathway = await getPathwayView(c.env.DB, c.req.param('id'));
  if (pathway === null) {
    throw notFound('Pathway');
  }
  setEtag(c, pathway.updatedAt);
  return c.json({ pathway });
});

pathwayRoutes.patch('/pathways/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, pathwayPatchSchema);
  if ((await getPathway(c.env.DB, id)) === null) {
    throw notFound('Pathway');
  }
  const pathway = await orStale(
    await updatePathway(c.env.DB, id, patch, ifMatch(c)),
    async () => await getPathwayView(c.env.DB, id),
  );
  return c.json({ pathway });
});

pathwayRoutes.delete('/pathways/:id', async (c) => {
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getPathway(c.env.DB, id));
  if (!(await deletePathway(c.env.DB, id))) {
    throw notFound('Pathway');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

pathwayRoutes.post('/pathways/:id/runs', async (c) => {
  const id = c.req.param('id');
  const pathway = await getPathway(c.env.DB, id);
  if (pathway === null) {
    throw notFound('Pathway');
  }
  const { dropId } = await parseJsonBody(c, runBodySchema);
  const drop = await getDrop(c.env.DB, dropId);
  const dropProperty = drop === null ? null : await propertyIdOf(c.env.DB, 'room', drop.roomId);
  // Another organization's run is answered as one that is not there.
  if (
    drop === null ||
    dropProperty === null ||
    (await organizationOfProperty(c.env.DB, dropProperty)) !== c.get('organizationId')
  ) {
    throw notFound('Cable run');
  }
  if (dropProperty !== pathway.propertyId) {
    throw invalid('A run can only join a pathway in its own property');
  }
  await addRunToPathway(c.env.DB, id, dropId);
  return c.json({ pathway: await getPathwayView(c.env.DB, id) });
});

pathwayRoutes.delete('/pathways/:id/runs/:dropId', async (c) => {
  const id = c.req.param('id');
  if ((await getPathway(c.env.DB, id)) === null) {
    throw notFound('Pathway');
  }
  if (!(await removeRunFromPathway(c.env.DB, id, c.req.param('dropId')))) {
    throw notFound('Run in this pathway');
  }
  return c.json({ pathway: await getPathwayView(c.env.DB, id) });
});
