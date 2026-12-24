// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canDeleteNode, canReachClient, isPortalAccount } from '../../shared/roles.ts';
import {
  type Client,
  clientInputSchema,
  type ClientPatch,
  clientPatchSchema,
} from '../../shared/schemas/client.ts';
import { propertyInputSchema } from '../../shared/schemas/property.ts';
import {
  createClient,
  getClient,
  listClientsWithSummary,
  organizationOfClient,
  updateClient,
} from '../db/clients.ts';
import { countsFor } from '../db/counts.ts';
import { countMembersScopedTo } from '../db/memberships.ts';
import { createProperty, getProperty, listPropertiesByClient } from '../db/properties.ts';
import { clientTree } from '../db/tree.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import { clientCopyOfProperty, clientCopyOfTree } from '../http/portal.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { type EditAction, logCreate, logEdit, removeNode } from './history.ts';
import { placeOf } from './place.ts';
import type { ClientDetail, ClientList } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const clientRoutes = new Hono<AppEnv>();

clientRoutes.get('/', async (c) => {
  // The organization's clients (0107); a scoped account sees its one client of
  // them, everyone else all of them.
  const user = c.get('user');
  const all = await listClientsWithSummary(c.env.DB, c.get('organizationId'));
  const body: ClientList = { clients: all.filter((client) => canReachClient(user, client.id)) };
  return c.json(body);
});

clientRoutes.post('/', async (c) => {
  // A client is a global namespace, so a client-limited account cannot create
  // one; `enforceClientScope` refuses this route outright before it runs.
  const { input, id: given } = await parseCreateBody(c, clientInputSchema);
  // A replay is of a client of this organization; an id another organization's
  // client holds is taken, never answered with that client.
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getClient(c.env.DB, at),
    { organizationId: c.get('organizationId') },
    async (existing) => ({ organizationId: await organizationOfClient(c.env.DB, existing.id) }),
  );
  if (replay !== null) {
    return c.json({ client: replay });
  }
  const client = await createClient(c.env.DB, c.get('organizationId'), input, given ?? undefined);
  await logCreate(c, 'client', client.id, 'Client');
  return c.json({ client }, HTTP_STATUS.CREATED);
});

clientRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const client = await getClient(c.env.DB, id);
  if (client === null) {
    throw notFound('Client');
  }
  const properties = await listPropertiesByClient(c.env.DB, id);
  const body: ClientDetail = {
    client,
    properties: isPortalAccount(c.get('user').role)
      ? properties.map((property) => clientCopyOfProperty(property))
      : properties,
    path: [{ type: 'client', id: client.id, name: client.name, identifier: client.identifier }],
  };
  setEtag(c, client.updatedAt);
  return c.json(body);
});

/** Apply an edit to a client; a revert comes through here too, recorded as one. */
export async function patchClient(
  c: Context<AppEnv>,
  id: string,
  patch: ClientPatch,
  action: EditAction = 'updated',
): Promise<Client> {
  const existing = await getClient(c.env.DB, id);
  if (existing === null) {
    throw notFound('Client');
  }
  const client = await orStale(
    await updateClient(c.env.DB, id, patch, ifMatch(c)),
    async () => await getClient(c.env.DB, id),
  );
  await logEdit(c, 'client', existing, patch, action);
  return client;
}

clientRoutes.patch('/:id', async (c) => {
  const client = await patchClient(c, c.req.param('id'), await parseJsonBody(c, clientPatchSchema));
  return c.json({ client });
});

clientRoutes.delete('/:id', async (c) => {
  if (!canDeleteNode(c.get('user').role, 'client')) {
    throw forbidden('Only an admin or the owner can delete a client');
  }
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getClient(c.env.DB, id));
  // Removing the client an account is limited to would unscope that account
  // (memberships.client_scope is ON DELETE SET NULL), widening it to every
  // client. Migrations 0056 and 0106 refuse this at the database as well.
  const scoped = await countMembersScopedTo(c.env.DB, id);
  if (scoped > 0) {
    throw conflict(
      scoped === 1
        ? '1 account is limited to this client; reassign or remove it first'
        : `${String(scoped)} accounts are limited to this client; reassign or remove them first`,
    );
  }
  if (!(await removeNode(c, 'client', id))) {
    throw notFound('Client');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

clientRoutes.get('/:id/counts', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json(await countsFor(c.env.DB, 'client', id));
});

clientRoutes.get('/:id/tree', async (c) => {
  const tree = await clientTree(c.env.DB, c.req.param('id'));
  if (tree === null) {
    throw notFound('Client');
  }
  return c.json(isPortalAccount(c.get('user').role) ? clientCopyOfTree(tree) : tree);
});

clientRoutes.post('/:id/properties', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, propertyInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const replay = await replayedCreate(given, input, async (at) => await getProperty(c.env.DB, at), {
    clientId: id,
  });
  if (replay !== null) {
    return c.json({ property: replay });
  }
  const property = await createProperty(
    c.env.DB,
    id,
    input,
    await placeOf(c, input),
    given ?? undefined,
  );
  await logCreate(c, 'property', property.id, 'Property');
  return c.json({ property }, HTTP_STATUS.CREATED);
});
