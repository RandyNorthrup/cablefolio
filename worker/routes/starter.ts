// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { rackLayout } from '../../shared/rack-layout.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  deviceSetInputSchema,
  type FirstRun,
  propertyFromTemplateInputSchema,
  workOrderFromTemplateInputSchema,
} from '../../shared/schemas/starter.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  deviceSetOf,
  deviceSetUnits,
  PROPERTY_TEMPLATES,
  WORK_ORDER_TEMPLATES,
} from '../../shared/starter-templates.ts';
import { getClient, getSampleClient } from '../db/clients.ts';
import { listItemsByRack } from '../db/items.ts';
import { getProperty } from '../db/properties.ts';
import { getRack } from '../db/racks.ts';
import { getRoom } from '../db/rooms.ts';
import { createSampleClient } from '../db/sample-client.ts';
import { selectOne } from '../db/sql.ts';
import {
  addDeviceSet,
  createPropertyFromTemplate,
  createWorkOrderFromTemplate,
} from '../db/starter.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import { requestIncludes } from '../http/plan.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange, logCreate, removeNode } from './history.ts';
import { placeOf } from './place.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// First run:
//   GET    /api/first-run                                 the guided path, read from what exists
//   POST   /api/sample-client                             add the sample client (managers)
//   DELETE /api/sample-client                             remove it, to the recycle bin (managers)
//   POST   /api/clients/:id/properties/from-template      a new property from a gallery template
//   POST   /api/racks/:id/device-sets                     a gallery device set into a rack
//   POST   /api/properties/:id/work-orders/from-template  a planned job from a gallery template
//
// The gallery is shared/starter-templates.ts; the builders are worker/db/
// starter.ts and worker/db/sample-client.ts. Each write is an ordinary write:
// the client scope, the archive guard, and the portal's allow list hold as they
// do for Add property, Add device, and New work order, and each is in the
// change history. The sample is the organization's to add and remove (one per
// organization, 0127), so those two are a manager's (an owner or admin with
// every client) and audited. A template's checklist joins the organization's
// checklist templates only where its plan has `checklist_templates`
// (worker/db/starter.ts `ensureChecklistTemplate`). The guided path reads the
// session's organization alone; the tenant guard holds the three by-id routes
// to it.

export const starterRoutes = new Hono<AppEnv>();

function actorOf(c: Context<AppEnv>) {
  const user = c.get('user');
  return { userId: user.id, username: user.username, displayName: user.displayName };
}

function assertManager(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (!canManageUsers(user.role) || user.clientScope !== null) {
    throw forbidden(
      'Only an admin or the owner with every client adds or removes the sample client',
    );
  }
}

interface FirstRunRow {
  client_id: string | null;
  property_id: string | null;
  devices: number;
  runs: number;
  shares: number;
}

/**
 * Whether each step of the organization's guided path is done, the sample left
 * out of every count; another organization's clients count for nothing.
 */
async function firstRun(db: D1Database, organizationId: string): Promise<FirstRun> {
  const real = 'SELECT id FROM clients WHERE sample = 0 AND organization_id = ?1';
  const realProperties = `SELECT id FROM properties WHERE client_id IN (${real})`;
  const row = await selectOne<FirstRunRow>(
    db
      .prepare(
        `SELECT
         (${real} ORDER BY created_at, id LIMIT 1) AS client_id,
         (SELECT id FROM properties WHERE client_id IN (${real}) ORDER BY created_at, id LIMIT 1) AS property_id,
         (SELECT count(*) FROM items WHERE property_id IN (${realProperties})) AS devices,
         (SELECT count(*) FROM cable_drops WHERE room_id IN
            (SELECT id FROM rooms WHERE property_id IN (${realProperties}))) AS runs,
         (SELECT count(*) FROM share_links WHERE property_id IN (${realProperties})) AS shares`,
      )
      .bind(organizationId),
  );
  const sample = await getSampleClient(db, organizationId);
  const sampleProperty =
    sample === null
      ? null
      : await selectOne<{ id: string }>(
          db
            .prepare(
              'SELECT id FROM properties WHERE client_id = ?1 ORDER BY created_at, id LIMIT 1',
            )
            .bind(sample.id),
        );
  return {
    sample:
      sample === null ? null : { clientId: sample.id, propertyId: sampleProperty?.id ?? null },
    steps: {
      client: row?.client_id !== null && row?.client_id !== undefined,
      property: row?.property_id !== null && row?.property_id !== undefined,
      devices: (row?.devices ?? 0) > 0,
      runs: (row?.runs ?? 0) > 0,
      shared: (row?.shares ?? 0) > 0,
    },
    clientId: row?.client_id ?? null,
    propertyId: row?.property_id ?? null,
  };
}

starterRoutes.get('/first-run', async (c) =>
  c.json(await firstRun(c.env.DB, c.get('organizationId'))),
);

starterRoutes.post('/sample-client', async (c) => {
  assertManager(c);
  const organizationId = c.get('organizationId');
  if ((await getSampleClient(c.env.DB, organizationId)) !== null) {
    throw conflict('The sample client is already here; remove it before adding it again');
  }
  const { client, property } = await createSampleClient(c.env.DB, organizationId, actorOf(c));
  await logCreate(c, 'client', client.id, 'Sample client');
  await audit(c, 'sample_client_added', { detail: client.name });
  return c.json({ clientId: client.id, propertyId: property.id }, HTTP_STATUS.CREATED);
});

starterRoutes.delete('/sample-client', async (c) => {
  assertManager(c);
  const sample = await getSampleClient(c.env.DB, c.get('organizationId'));
  if (sample === null) {
    throw notFound('Sample client');
  }
  if (!(await removeNode(c, 'client', sample.id))) {
    throw notFound('Sample client');
  }
  await audit(c, 'sample_client_removed', { detail: `${sample.name}, to the recycle bin` });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

starterRoutes.post('/clients/:id/properties/from-template', async (c) => {
  const clientId = c.req.param('id');
  const input = await parseJsonBody(c, propertyFromTemplateInputSchema);
  if ((await getClient(c.env.DB, clientId)) === null) {
    throw notFound('Client');
  }
  const template = PROPERTY_TEMPLATES.find((entry) => entry.key === input.template);
  if (template === undefined) {
    throw notFound('Property template');
  }
  const made = await createPropertyFromTemplate(
    c.env.DB,
    c.get('organizationId'),
    clientId,
    template,
    input.property,
    await placeOf(c, input.property),
    actorOf(c),
    await requestIncludes(c, 'checklist_templates'),
  );
  await logChange(c, {
    action: 'created',
    type: 'property',
    id: made.property.id,
    summary: `Property added from the ${template.name} template: ${String(made.rooms.length)} rooms, ${made.rack.name} with ${String(made.devices.length)} devices, ${String(made.vlans.length)} VLANs, and the ${made.checklist.name} checklist`,
  });
  return c.json({ property: made.property, checklistId: made.checklist.id }, HTTP_STATUS.CREATED);
});

starterRoutes.post('/racks/:id/device-sets', async (c) => {
  const rackId = c.req.param('id');
  const { set: key } = await parseJsonBody(c, deviceSetInputSchema);
  const rack = await getRack(c.env.DB, rackId);
  if (rack === null) {
    throw notFound('Rack');
  }
  const set = deviceSetOf(key);
  const needed = deviceSetUnits(set);
  const { free } = rackLayout(rack.units, await listItemsByRack(c.env.DB, rack.id));
  if (rack.units !== null && free < needed) {
    throw conflict(
      `${set.name} takes ${String(needed)}U and ${rack.name} has ${String(free)}U free; make room or pick a bigger rack`,
    );
  }
  const items = await addDeviceSet(c.env.DB, { rackId: rack.id }, set, 'installed');
  for (const item of items) {
    await logCreate(c, 'item', item.id, `Device (from the ${set.name} set)`);
  }
  return c.json({ items }, HTTP_STATUS.CREATED);
});

starterRoutes.post('/properties/:id/work-orders/from-template', async (c) => {
  const propertyId = c.req.param('id');
  const input = await parseJsonBody(c, workOrderFromTemplateInputSchema);
  if ((await getProperty(c.env.DB, propertyId)) === null) {
    throw notFound('Property');
  }
  const room = await getRoom(c.env.DB, input.roomId);
  if (room?.propertyId !== propertyId) {
    throw notFound('Room on this property');
  }
  const template = WORK_ORDER_TEMPLATES.find((entry) => entry.key === input.template);
  if (template === undefined) {
    throw notFound('Work-order template');
  }
  const made = await createWorkOrderFromTemplate(
    c.env.DB,
    c.get('organizationId'),
    propertyId,
    room.id,
    template,
    actorOf(c),
    await requestIncludes(c, 'checklist_templates'),
  );
  await logChange(c, {
    action: 'created',
    type: 'property',
    id: propertyId,
    summary: `Work order “${made.workOrder.title}” added from the ${template.name} template by ${shownName(c.get('user'))}: ${made.rack.name} in ${room.name} with ${String(made.devices.length)} planned devices, and the ${made.checklist.name} checklist`,
  });
  return c.json({ workOrder: made.workOrder }, HTTP_STATUS.CREATED);
});
