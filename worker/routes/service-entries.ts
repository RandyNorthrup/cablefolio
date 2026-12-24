// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, serviceChanges } from '../../shared/history.ts';
import {
  type ServiceEntry,
  serviceEntryInputSchema,
  serviceEntryPatchSchema,
} from '../../shared/schemas/service-entry.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { getItem } from '../db/items.ts';
import {
  createServiceEntry,
  deleteServiceEntry,
  getServiceEntry,
  listServiceEntries,
  updateServiceEntry,
} from '../db/service-entries.ts';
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

// A device's service history: visits, inspections, repairs, and the
// deficiencies somebody found.
//   GET    /api/items/:id/service   the device's history, the newest work first
//   POST   /api/items/:id/service   { kind, status, occurredOn, summary, notes, technician }
//   GET    /api/service/:id         one entry, with its ETag
//   PATCH  /api/service/:id         any of those fields (closing a deficiency is one)
//   DELETE /api/service/:id
// Every write is a change-history entry on the device and its ancestors, and
// the property's "Needs attention" row for open deficiencies
// (worker/db/overview.ts) reads the same table.

export const serviceEntryRoutes = new Hono<AppEnv>();

async function itemFromParams(c: Context<AppEnv>): Promise<string> {
  const id = z.parse(z.string(), c.req.param('id'));
  if ((await getItem(c.env.DB, id)) === null) {
    throw notFound('Device');
  }
  return id;
}

/** The entry behind `:id`, or a 404. The scope middleware has already placed it. */
async function entryOr404(c: Context<AppEnv>): Promise<ServiceEntry> {
  const entry = await getServiceEntry(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (entry === null) {
    throw notFound('Service entry');
  }
  return entry;
}

serviceEntryRoutes.get('/items/:id/service', async (c) => {
  const itemId = await itemFromParams(c);
  return c.json({ entries: await listServiceEntries(c.env.DB, itemId) });
});

serviceEntryRoutes.post('/items/:id/service', async (c) => {
  const { input, id: given } = await parseCreateBody(c, serviceEntryInputSchema);
  const itemId = await itemFromParams(c);
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getServiceEntry(c.env.DB, at),
    { itemId },
  );
  if (replay !== null) {
    return c.json({ entry: replay });
  }
  const user = c.get('user');
  const entry = await createServiceEntry(
    c.env.DB,
    itemId,
    input,
    { userId: user.id, username: user.username, displayName: shownName(user) },
    given ?? undefined,
  );
  await logChange(c, {
    action: 'service_added',
    type: 'item',
    id: itemId,
    summary: entry.summary,
  });
  return c.json({ entry }, HTTP_STATUS.CREATED);
});

serviceEntryRoutes.get('/service/:id', async (c) => {
  const entry = await entryOr404(c);
  setEtag(c, entry.updatedAt);
  return c.json({ entry });
});

serviceEntryRoutes.patch('/service/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, serviceEntryPatchSchema);
  const existing = await entryOr404(c);
  const entry = await orStale(
    await updateServiceEntry(c.env.DB, id, patch, ifMatch(c)),
    async () => await getServiceEntry(c.env.DB, id),
  );
  const fields = serviceChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      action: 'service_edited',
      type: 'item',
      id: entry.itemId,
      summary: `${entry.summary}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ entry });
});

serviceEntryRoutes.delete('/service/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await entryOr404(c);
  await assertFreshBefore(c, async () => await getServiceEntry(c.env.DB, id));
  const entry = await deleteServiceEntry(c.env.DB, id);
  if (entry === null) {
    throw notFound('Service entry');
  }
  await logChange(c, {
    action: 'service_removed',
    type: 'item',
    id: entry.itemId,
    summary: entry.summary,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
