// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, contactChanges } from '../../shared/history.ts';
import {
  contactInputSchema,
  type ContactNodeType,
  contactPatchSchema,
} from '../../shared/schemas/contact.ts';
import {
  createContact,
  deleteContact,
  getContact,
  listContacts,
  updateContact,
} from '../db/contacts.ts';
import { pathFor } from '../db/paths.ts';
import { notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange, SEGMENT_TO_TYPE } from './history.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Who to call about a client or a property:
//   GET    /api/{clients,properties}/:id/contacts   the preferred one first
//   POST   /api/{clients,properties}/:id/contacts   { name, role, phone, email, preferred } → { contact }
//   PATCH  /api/contacts/:id                        any of those fields
//   DELETE /api/contacts/:id
// Every write is a change-history entry on the node, so who was added,
// edited (field by field), or removed stays readable from the node and
// every ancestor.

export const contactRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties}/:id/contacts';
const segmentSchema = z.enum(['clients', 'properties']);

async function nodeFromParams(
  c: Context<AppEnv>,
): Promise<{ type: ContactNodeType; id: string; path: PathEntry[] }> {
  const type = SEGMENT_TO_TYPE[z.parse(segmentSchema, c.req.param('kind'))];
  const id = c.req.param('id') ?? '';
  const path = await pathFor(c.env.DB, type, id);
  if (path === null) {
    throw notFound(`The ${type}`);
  }
  return { type, id, path };
}

contactRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  return c.json({ contacts: await listContacts(c.env.DB, node.type, node.id) });
});

contactRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, contactInputSchema);
  const node = await nodeFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getContact(c.env.DB, at), {
    nodeType: node.type,
    nodeId: node.id,
  });
  if (replay !== null) {
    return c.json({ contact: replay });
  }
  const contact = await createContact(c.env.DB, node.type, node.id, input, given ?? undefined);
  await logChange(c, {
    action: 'contact_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: contact.name,
  });
  return c.json({ contact }, HTTP_STATUS.CREATED);
});

contactRoutes.patch('/contacts/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, contactPatchSchema);
  const existing = await getContact(c.env.DB, id);
  if (existing === null) {
    throw notFound('Contact');
  }
  const contact = await orStale(
    await updateContact(c.env.DB, id, patch, ifMatch(c)),
    async () => await getContact(c.env.DB, id),
  );
  const fields = contactChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      action: 'contact_edited',
      type: existing.nodeType,
      id: existing.nodeId,
      summary: `${contact.name}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ contact });
});

contactRoutes.delete('/contacts/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await assertFreshBefore(c, async () => await getContact(c.env.DB, id));
  const contact = await deleteContact(c.env.DB, id);
  if (contact === null) {
    throw notFound('Contact');
  }
  await logChange(c, {
    action: 'contact_removed',
    type: contact.nodeType,
    id: contact.nodeId,
    summary: contact.name,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
