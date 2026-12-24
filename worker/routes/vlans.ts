// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, vlanChanges } from '../../shared/history.ts';
import { vlanInputSchema, vlanPatchSchema } from '../../shared/schemas/vlan.ts';
import { vlanLabel } from '../../shared/vlan.ts';
import {
  createVlan,
  deleteVlan,
  getVlan,
  listClientVlans,
  listVlans,
  updateVlan,
  vlanIdWithTag,
} from '../db/vlans.ts';
import { conflict, notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { clientOrPropertyFromParams, logChange, rowHistoryNode } from './history.ts';
import type { AppEnv } from '../app-env.ts';

// The VLAN and subnet table of a client:
//   GET    /api/clients/:id/vlans      every VLAN of the client, shared rows first
//   POST   /api/clients/:id/vlans      a VLAN the whole client shares
//   GET    /api/properties/:id/vlans   what applies here: the client's, then this property's
//   POST   /api/properties/:id/vlans   a VLAN of this property alone
//   GET    /api/vlans/:id              one VLAN
//   PATCH  /api/vlans/:id              any of the fields
//   DELETE /api/vlans/:id
// A tag already in scope is a 409 rather than a second row, from either a
// create or an edit that moves a tag: a property cannot hold the tag twice,
// and it cannot hold a tag its client already shares. Every write is a
// change-history entry on the node it belongs to — the client for a shared
// row, the property for its own — so who added, edited (field by field), or
// removed a VLAN stays readable from there and from the client above it.

export const vlanRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties}/:id/vlans';

/** The tag must be free in this scope, unless the row that holds it is this one. */
async function requireFreeTag(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  tag: number,
  ownId: string | null,
): Promise<void> {
  const holder = await vlanIdWithTag(db, clientId, propertyId, tag);
  if (holder !== null && holder !== ownId) {
    const where = propertyId === null ? 'this client' : 'this property or its client';
    throw conflict(`VLAN ${String(tag)} is already on ${where}`);
  }
}

vlanRoutes.get(NODE_PATH, async (c) => {
  const node = await clientOrPropertyFromParams(c);
  return c.json({
    vlans:
      node.type === 'client'
        ? await listClientVlans(c.env.DB, node.id)
        : await listVlans(c.env.DB, node.id),
  });
});

vlanRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, vlanInputSchema);
  const node = await clientOrPropertyFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getVlan(c.env.DB, at), {
    clientId: node.clientId,
    propertyId: node.propertyId,
  });
  if (replay !== null) {
    return c.json({ vlan: replay });
  }
  await requireFreeTag(c.env.DB, node.clientId, node.propertyId, input.tag, null);
  const vlan = await createVlan(
    c.env.DB,
    node.clientId,
    node.propertyId,
    input,
    given ?? undefined,
  );
  await logChange(c, {
    action: 'vlan_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: vlanLabel(vlan),
  });
  return c.json({ vlan }, HTTP_STATUS.CREATED);
});

vlanRoutes.get('/vlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const vlan = await getVlan(c.env.DB, id);
  if (vlan === null) {
    throw notFound('VLAN');
  }
  return c.json({ vlan });
});

vlanRoutes.patch('/vlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, vlanPatchSchema);
  const existing = await getVlan(c.env.DB, id);
  if (existing === null) {
    throw notFound('VLAN');
  }
  if (patch.tag !== undefined) {
    await requireFreeTag(c.env.DB, existing.clientId, existing.propertyId, patch.tag, id);
  }
  const vlan = await orStale(
    await updateVlan(c.env.DB, id, patch, ifMatch(c)),
    async () => await getVlan(c.env.DB, id),
  );
  const fields = vlanChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      ...rowHistoryNode(existing),
      action: 'vlan_edited',
      summary: `${vlanLabel(vlan)}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ vlan });
});

vlanRoutes.delete('/vlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await assertFreshBefore(c, async () => await getVlan(c.env.DB, id));
  const vlan = await deleteVlan(c.env.DB, id);
  if (vlan === null) {
    throw notFound('VLAN');
  }
  await logChange(c, { ...rowHistoryNode(vlan), action: 'vlan_removed', summary: vlanLabel(vlan) });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
