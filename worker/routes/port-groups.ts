// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { describePortGroup } from '../../shared/port-groups.ts';
import { portGroupInputSchema } from '../../shared/schemas/port-group.ts';
import { getClient } from '../db/clients.ts';
import {
  createPortGroup,
  deletePortGroup,
  getPortGroup,
  listPortGroupsByClient,
} from '../db/port-groups.ts';
import { assertDevicesWritable } from '../http/archive-guard.ts';
import { notFound } from '../http/errors.ts';
import { replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import { assertPortGroup } from './rules.ts';
import type { PortGroup } from '../../shared/schemas/port-group.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// LAG and mirror groups on a device, scoped to a client:
//   GET    /api/clients/:id/port-groups   every group of the client
//   POST   /api/clients/:id/port-groups   make one (shared rules decide)
//   DELETE /api/port-groups/:id
// Deleting the device or the client removes its groups through the foreign
// keys; the group carries only port numbers, so no port row is touched.

export const portGroupRoutes = new Hono<AppEnv>();

/** Record a group added or removed under its device, so the change history shows it. */
async function logGroup(
  c: Context<AppEnv>,
  action: 'added' | 'removed',
  group: PortGroup,
): Promise<void> {
  await logChange(c, {
    action: 'updated',
    type: 'item',
    id: group.itemId,
    summary: `Link group ${action}: ${describePortGroup(group)}`,
  });
}

portGroupRoutes.get('/clients/:id/port-groups', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ portGroups: await listPortGroupsByClient(c.env.DB, id) });
});

portGroupRoutes.post('/clients/:id/port-groups', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, portGroupInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getPortGroup(c.env.DB, at),
    { clientId: id },
  );
  if (replay !== null) {
    return c.json({ portGroup: replay });
  }
  // The device is named in the body, not the path: refuse a group on a device
  // in an archived property, as a link is refused.
  await assertDevicesWritable(c.env.DB, c.get('organizationId'), [input.itemId]);
  await assertPortGroup(c.env.DB, id, input);
  const portGroup = await createPortGroup(c.env.DB, id, input, given ?? undefined);
  await logGroup(c, 'added', portGroup);
  return c.json({ portGroup }, HTTP_STATUS.CREATED);
});

portGroupRoutes.delete('/port-groups/:id', async (c) => {
  const id = c.req.param('id');
  const portGroup = await getPortGroup(c.env.DB, id);
  if (portGroup === null || !(await deletePortGroup(c.env.DB, id))) {
    throw notFound('Port group');
  }
  await logGroup(c, 'removed', portGroup);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
