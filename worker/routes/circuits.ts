// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { circuitChanges, changedLabels } from '../../shared/history.ts';
import {
  circuitInputSchema,
  circuitPatchSchema,
  describeCircuit,
} from '../../shared/schemas/circuit.ts';
import {
  createCircuit,
  deleteCircuit,
  getCircuit,
  listCircuits,
  updateCircuit,
} from '../db/circuits.ts';
import { notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange, nodeFromParams } from './history.ts';
import type { AppEnv } from '../app-env.ts';

// The ISP circuits of a client:
//   GET    /api/clients/:id/circuits   the client's circuits, by provider
//   POST   /api/clients/:id/circuits   { provider, reference, bandwidth…, contract dates }
//   GET    /api/circuits/:id           one circuit
//   PATCH  /api/circuits/:id           any of those fields
//   DELETE /api/circuits/:id
// A gateway's WAN link names one by id in its own details, so removing a
// circuit leaves the link's address fields alone — the service has gone, not
// the link. Every write is a change-history entry on the client.

export const circuitRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients}/:id/circuits';

circuitRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  return c.json({ circuits: await listCircuits(c.env.DB, node.id) });
});

circuitRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, circuitInputSchema);
  const node = await nodeFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getCircuit(c.env.DB, at), {
    clientId: node.id,
  });
  if (replay !== null) {
    return c.json({ circuit: replay });
  }
  const circuit = await createCircuit(c.env.DB, node.id, input, given ?? undefined);
  await logChange(c, {
    action: 'circuit_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: describeCircuit(circuit),
  });
  return c.json({ circuit }, HTTP_STATUS.CREATED);
});

circuitRoutes.get('/circuits/:id', async (c) => {
  const circuit = await getCircuit(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (circuit === null) {
    throw notFound('Circuit');
  }
  return c.json({ circuit });
});

circuitRoutes.patch('/circuits/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, circuitPatchSchema);
  const existing = await getCircuit(c.env.DB, id);
  if (existing === null) {
    throw notFound('Circuit');
  }
  const circuit = await orStale(
    await updateCircuit(c.env.DB, id, patch, ifMatch(c)),
    async () => await getCircuit(c.env.DB, id),
  );
  const fields = circuitChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      action: 'circuit_edited',
      type: 'client',
      id: existing.clientId,
      summary: `${describeCircuit(circuit)}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ circuit });
});

circuitRoutes.delete('/circuits/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await assertFreshBefore(c, async () => await getCircuit(c.env.DB, id));
  const circuit = await deleteCircuit(c.env.DB, id);
  if (circuit === null) {
    throw notFound('Circuit');
  }
  await logChange(c, {
    action: 'circuit_removed',
    type: 'client',
    id: circuit.clientId,
    summary: describeCircuit(circuit),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
