// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { runEndsForLink } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  connectionInputSchema,
  connectionPatchSchema,
  RUN_OWNED_LINK_FIELDS,
} from '../../shared/schemas/connection.ts';
import { getDrop } from '../db/cable-drops.ts';
import { getClient } from '../db/clients.ts';
import {
  createConnection,
  deleteConnection,
  getConnection,
  listConnectionsByClient,
  updateConnection,
} from '../db/connections.ts';
import { getRoom } from '../db/rooms.ts';
import { assertDevicesWritable } from '../http/archive-guard.ts';
import { invalid, notFound } from '../http/errors.ts';
import { ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { patchDrop } from './drops.ts';
import { logLink, logLinkChange } from './history.ts';
import { assertConnection } from './rules.ts';
import { assertDropEnds, assertRunLink } from './run-links.ts';
import type { CableDrop, CableDropPatch } from '../../shared/schemas/cable-drop.ts';
import type { ConnectionInput } from '../../shared/schemas/connection.ts';
import type { AppEnv } from '../app-env.ts';

// Links between devices, scoped to a client:
//   GET    /api/clients/:id/connections   every link of the client
//   POST   /api/clients/:id/connections   make one (shared rules decide)
//   PATCH  /api/connections/:id           change its label, status, cable, or notes
//   DELETE /api/connections/:id
// Deleting an item or a client removes its links through the foreign keys;
// deleting a cable run leaves the link but forgets which run carried it.

export const connectionRoutes = new Hono<AppEnv>();

connectionRoutes.get('/clients/:id/connections', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ connections: await listConnectionsByClient(c.env.DB, id) });
});

/**
 * The run a link is made over takes the link's far device as its own end,
 * so the run's page, the map, the report, and the floor plan say
 * where it goes without anyone editing it. Judged here, before the link is
 * written, by the same rules a run edit is held to: a run that cannot take
 * the end refuses the link, rather than a link being left with a run that
 * still says it goes to a room.
 */
async function runAdoption(
  db: D1Database,
  dropId: string,
  input: ConnectionInput,
): Promise<{ readonly drop: CableDrop; readonly patch: CableDropPatch } | null> {
  const drop = await getDrop(db, dropId);
  const patch = drop === null ? null : runEndsForLink(drop, input);
  if (drop === null || patch === null) {
    return null;
  }
  const room = await getRoom(db, drop.roomId);
  if (room === null) {
    throw notFound('Room');
  }
  const next: CableDrop = {
    ...drop,
    fromNode: patch.fromNode === undefined ? drop.fromNode : patch.fromNode,
    toNode: patch.toNode === undefined ? drop.toNode : patch.toNode,
  };
  await assertDropEnds(db, room.propertyId, next, drop.id);
  await assertRunLink(db, next);
  return { drop, patch };
}

connectionRoutes.post('/clients/:id/connections', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, connectionInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getConnection(c.env.DB, at),
    { clientId: id },
  );
  if (replay !== null) {
    return c.json({ connection: replay });
  }
  await assertDevicesWritable(c.env.DB, c.get('organizationId'), [input.a.itemId, input.b.itemId]);
  await assertConnection(c.env.DB, id, input);
  const adoption = input.dropId === null ? null : await runAdoption(c.env.DB, input.dropId, input);
  const connection = await createConnection(c.env.DB, id, input, given ?? undefined);
  await logLink(c, 'linked', connection);
  if (adoption !== null) {
    // The run's edit path records the new end and finds this link already
    // standing for the run, so it makes no second one.
    await patchDrop(c, adoption.drop.id, adoption.patch);
  }
  return c.json({ connection }, HTTP_STATUS.CREATED);
});

connectionRoutes.patch('/connections/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, connectionPatchSchema);
  const existing = await getConnection(c.env.DB, id);
  if (existing === null) {
    throw notFound('Connection');
  }
  if (
    existing.dropId !== null &&
    RUN_OWNED_LINK_FIELDS.some((field) => patch[field] !== undefined)
  ) {
    const drop = await getDrop(c.env.DB, existing.dropId);
    throw invalid(
      `This link is carried by the run ${drop?.label ?? ''}: its cable, color, length, and test are the run's, so edit the run`,
    );
  }
  const connection = await orStale(
    await updateConnection(c.env.DB, id, patch, ifMatch(c)),
    async () => await getConnection(c.env.DB, id),
  );
  await logLinkChange(c, existing, connection);
  return c.json({ connection });
});

connectionRoutes.delete('/connections/:id', async (c) => {
  const id = c.req.param('id');
  const connection = await getConnection(c.env.DB, id);
  if (connection === null || !(await deleteConnection(c.env.DB, id))) {
    throw notFound('Connection');
  }
  await logLink(c, 'unlinked', connection);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
