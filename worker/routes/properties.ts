// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canDeleteNode, isPortalAccount } from '../../shared/roles.ts';
import { itemInputSchema } from '../../shared/schemas/item.ts';
import {
  type Property,
  type PropertyPatch,
  propertyPatchSchema,
} from '../../shared/schemas/property.ts';
import { roomInputSchema } from '../../shared/schemas/room.ts';
import { countsFor } from '../db/counts.ts';
import { getSealedCredentials } from '../db/credentials.ts';
import { listItemsByProperty } from '../db/items.ts';
import { pathForProperty } from '../db/paths.ts';
import { getProperty, setPlace, updateProperty } from '../db/properties.ts';
import { createRoom, getRoom, listTopLevelRooms } from '../db/rooms.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { clientCopyOfProperty } from '../http/portal.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { type EditAction, logCreate, logEdit, removeNode } from './history.ts';
import { addressChanged, ensurePlaced, placeOf } from './place.ts';
import { assertItemFitsContainer, assertRoomFloor, saveItem } from './rules.ts';
import type { PropertyDetail } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const propertyRoutes = new Hono<AppEnv>();

propertyRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const property = await getProperty(c.env.DB, id);
  const path = await pathForProperty(c.env.DB, id);
  if (property === null || path === null) {
    throw notFound('Property');
  }
  // Whether sealed access codes exist and when they last changed; never the codes.
  const sealed = await getSealedCredentials(c.env.DB, id, 'property_access');
  setEtag(c, property.updatedAt);
  const placed = await ensurePlaced(c, property);
  const body: PropertyDetail = {
    property: isPortalAccount(c.get('user').role) ? clientCopyOfProperty(placed) : placed,
    rooms: await listTopLevelRooms(c.env.DB, id),
    path,
    access:
      sealed === null
        ? { stored: false, updatedAt: null }
        : { stored: true, updatedAt: sealed.updatedAt },
  };
  return c.json(body);
});

/** Apply an edit to a property; a revert comes through here too, recorded as one. */
export async function patchProperty(
  c: Context<AppEnv>,
  id: string,
  patch: PropertyPatch,
  action: EditAction = 'updated',
): Promise<Property> {
  const existing = await getProperty(c.env.DB, id);
  if (existing === null) {
    throw notFound('Property');
  }
  let property = await orStale(
    await updateProperty(c.env.DB, id, patch, ifMatch(c)),
    async () => await getProperty(c.env.DB, id),
  );
  if (addressChanged(patch)) {
    await setPlace(c.env.DB, id, await placeOf(c, property));
    property = (await getProperty(c.env.DB, id)) ?? property;
  }
  await logEdit(c, 'property', existing, patch, action);
  return property;
}

propertyRoutes.patch('/:id', async (c) => {
  const property = await patchProperty(
    c,
    c.req.param('id'),
    await parseJsonBody(c, propertyPatchSchema),
  );
  return c.json({ property });
});

propertyRoutes.delete('/:id', async (c) => {
  if (!canDeleteNode(c.get('user').role, 'property')) {
    throw forbidden('Only an admin or the owner can delete a property');
  }
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getProperty(c.env.DB, id));
  if (!(await removeNode(c, 'property', id))) {
    throw notFound('Property');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

propertyRoutes.get('/:id/counts', async (c) => {
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json(await countsFor(c.env.DB, 'property', id));
});

propertyRoutes.post('/:id/rooms', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, roomInputSchema);
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  const replay = await replayedCreate(given, input, async (at) => await getRoom(c.env.DB, at), {
    propertyId: id,
    parentRoomId: null,
  });
  if (replay !== null) {
    return c.json({ room: replay });
  }
  await assertRoomFloor(c.env.DB, id, input.floorId);
  const room = await createRoom(c.env.DB, id, null, input, given ?? undefined);
  await logCreate(c, 'room', room.id, 'Room');
  return c.json({ room }, HTTP_STATUS.CREATED);
});

/** The property's inventory: every item that belongs to it, placed or not. */
propertyRoutes.get('/:id/inventory', async (c) => {
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json({ items: await listItemsByProperty(c.env.DB, id) });
});

/** Add an item straight to inventory, unplaced, to be assigned to a room later. */
propertyRoutes.post('/:id/items', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, itemInputSchema);
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  assertItemFitsContainer(input.type, input.details, { propertyId: id });
  return await saveItem(c, { propertyId: id }, id, input, given);
});
