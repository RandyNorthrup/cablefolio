// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  danteImportInputSchema,
  danteRouteInputSchema,
  danteRoutePatchSchema,
  describeDanteRoute,
} from '../../shared/dante.ts';
import { plural } from '../../shared/plural.ts';
import {
  createDanteRoute,
  deleteDanteRoute,
  getDanteRoute,
  importDanteRoutes,
  listDanteRoutes,
  updateDanteRoute,
} from '../db/dante.ts';
import { notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange, nodeFromParams } from './history.ts';
import type { AppEnv } from '../app-env.ts';

// Property-scoped Dante audio routing tables (migration 0135):
//   GET    /api/properties/:id/dante-routes
//   POST   /api/properties/:id/dante-routes
//   POST   /api/properties/:id/dante-routes/import
//   PATCH  /api/dante-routes/:id
//   DELETE /api/dante-routes/:id

export const danteRoutes = new Hono<AppEnv>();

const PROPERTY_PATH = '/:kind{properties}/:id/dante-routes';

danteRoutes.get(PROPERTY_PATH, async (c) => {
  const node = await nodeFromParams(c);
  return c.json({ routes: await listDanteRoutes(c.env.DB, node.id) });
});

danteRoutes.post(PROPERTY_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, danteRouteInputSchema);
  const node = await nodeFromParams(c);
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getDanteRoute(c.env.DB, at),
    {
      propertyId: node.id,
    },
  );
  if (replay !== null) {
    return c.json({ route: replay });
  }
  const route = await createDanteRoute(c.env.DB, node.id, input, given ?? undefined);
  await logChange(c, {
    action: 'updated',
    type: 'property',
    id: node.id,
    path: node.path,
    summary: `Dante route added: ${describeDanteRoute(route)}`,
  });
  return c.json({ route }, HTTP_STATUS.CREATED);
});

danteRoutes.post(`${PROPERTY_PATH}/import`, async (c) => {
  const node = await nodeFromParams(c);
  const input = await parseJsonBody(c, danteImportInputSchema);
  const result = await importDanteRoutes(c.env.DB, node.id, input.routes, input.replace);
  await logChange(c, {
    action: 'updated',
    type: 'property',
    id: node.id,
    path: node.path,
    summary: input.replace
      ? `Dante routing replaced (${String(result.imported)} imported, ${String(result.replaced)} removed)`
      : `Dante routing imported (${plural(result.imported, 'route', 'routes')} added)`,
  });
  return c.json(result, HTTP_STATUS.CREATED);
});

danteRoutes.patch('/dante-routes/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, danteRoutePatchSchema);
  const existing = await getDanteRoute(c.env.DB, id);
  if (existing === null) {
    throw notFound('Dante route');
  }
  const route = await orStale(
    await updateDanteRoute(c.env.DB, id, patch, ifMatch(c)),
    async () => await getDanteRoute(c.env.DB, id),
  );
  await logChange(c, {
    action: 'updated',
    type: 'property',
    id: existing.propertyId,
    summary: `Dante route updated: ${describeDanteRoute(route)}`,
  });
  return c.json({ route });
});

danteRoutes.delete('/dante-routes/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const existing = await getDanteRoute(c.env.DB, id);
  await assertFreshBefore(c, async () => await Promise.resolve(existing));
  if (existing === null || !(await deleteDanteRoute(c.env.DB, id))) {
    throw notFound('Dante route');
  }
  await logChange(c, {
    action: 'updated',
    type: 'property',
    id: existing.propertyId,
    summary: `Dante route removed: ${describeDanteRoute(existing)}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
