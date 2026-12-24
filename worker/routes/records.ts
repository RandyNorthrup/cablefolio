// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, recordChanges } from '../../shared/history.ts';
import {
  type ExpiringRecord,
  recordInputSchema,
  recordPatchSchema,
} from '../../shared/schemas/record.ts';
import { pathFor } from '../db/paths.ts';
import { getProperty } from '../db/properties.ts';
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from '../db/records.ts';
import { canReach } from '../http/client-scope.ts';
import { notFound } from '../http/errors.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Expiring records: things with a renewal date that are not devices.
//   GET    /api/clients/:id/records   the client's records, the soonest to expire first
//   POST   /api/clients/:id/records   { kind, name, identifier, expiresOn, renewalNotes } → { record }
//   GET    /api/records/:id           one record, with its ETag
//   PATCH  /api/records/:id           any of those fields
//   DELETE /api/records/:id
// Every write is a change-history entry on the client, and the two
// "Needs attention" rows (worker/db/overview.ts) read the same table.

export const recordRoutes = new Hono<AppEnv>();

async function clientFromParams(c: Context<AppEnv>): Promise<string> {
  const id = z.parse(z.string(), c.req.param('id'));
  if ((await pathFor(c.env.DB, 'client', id)) === null) {
    throw notFound('The client');
  }
  return id;
}

recordRoutes.get('/properties/:id/records', async (c) => {
  const property = await getProperty(c.env.DB, c.req.param('id'));
  if (property === null || !(await canReach(c, property.clientId))) throw notFound('Property');
  return c.json({ records: await listRecords(c.env.DB, property.clientId, property.id) });
});
recordRoutes.post('/properties/:id/records', async (c) => {
  const property = await getProperty(c.env.DB, c.req.param('id'));
  if (property === null || !(await canReach(c, property.clientId))) throw notFound('Property');
  const { input, id: given } = await parseCreateBody(c, recordInputSchema);
  const replay = await replayedCreate(given, input, async (at) => await getRecord(c.env.DB, at), {
    clientId: property.clientId,
    propertyId: property.id,
  });
  if (replay !== null) return c.json({ record: replay });
  const record = await createRecord(
    c.env.DB,
    property.clientId,
    input,
    given ?? undefined,
    property.id,
  );
  await logChange(c, {
    action: 'record_added',
    type: 'property',
    id: property.id,
    summary: record.name,
  });
  return c.json({ record }, HTTP_STATUS.CREATED);
});

recordRoutes.get('/clients/:id/records', async (c) => {
  const clientId = await clientFromParams(c);
  return c.json({ records: await listRecords(c.env.DB, clientId) });
});

recordRoutes.post('/clients/:id/records', async (c) => {
  const { input, id: given } = await parseCreateBody(c, recordInputSchema);
  const clientId = await clientFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getRecord(c.env.DB, at), {
    clientId,
    propertyId: null,
  });
  if (replay !== null) {
    return c.json({ record: replay });
  }
  const record = await createRecord(c.env.DB, clientId, input, given ?? undefined);
  await logChange(c, {
    action: 'record_added',
    type: 'client',
    id: clientId,
    summary: record.name,
  });
  return c.json({ record }, HTTP_STATUS.CREATED);
});

async function recordOr404(c: Context<AppEnv>): Promise<ExpiringRecord> {
  const record = await getRecord(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (record === null || !(await canReach(c, record.clientId))) {
    throw notFound('Record');
  }
  return record;
}

recordRoutes.get('/records/:id', async (c) => {
  const record = await recordOr404(c);
  setEtag(c, record.updatedAt);
  return c.json({ record });
});

recordRoutes.patch('/records/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, recordPatchSchema);
  const existing = await recordOr404(c);
  const record = await orStale(
    await updateRecord(c.env.DB, id, patch, ifMatch(c)),
    async () => await getRecord(c.env.DB, id),
  );
  const fields = recordChanges(
    {
      kind: existing.kind,
      name: existing.name,
      identifier: existing.identifier,
      expiresOn: existing.expiresOn,
      renewalNotes: existing.renewalNotes,
      customTypeId: existing.customTypeId,
      customValues: existing.customValues,
    },
    patch,
  );
  if (fields.length > 0) {
    await logChange(c, {
      action: 'record_edited',
      type: record.propertyId == null ? 'client' : 'property',
      id: record.propertyId ?? record.clientId,
      summary: `${record.name}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ record });
});

recordRoutes.delete('/records/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await recordOr404(c);
  await assertFreshBefore(c, async () => await getRecord(c.env.DB, id));
  const record = await deleteRecord(c.env.DB, id);
  if (record === null || !(await canReach(c, record.clientId))) {
    throw notFound('Record');
  }
  await logChange(c, {
    action: 'record_removed',
    type: record.propertyId == null ? 'client' : 'property',
    id: record.propertyId ?? record.clientId,
    summary: record.name,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
