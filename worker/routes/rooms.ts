// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { cableDropInputSchema } from '../../shared/schemas/cable-drop.ts';
import { itemInputSchema } from '../../shared/schemas/item.ts';
import { rackInputSchema } from '../../shared/schemas/rack.ts';
import {
  roomInputSchema,
  type RoomPatch,
  roomPatchSchema,
  type Room,
} from '../../shared/schemas/room.ts';
import { findRoomTree } from '../../shared/tree.ts';
import { cableIdTaken, createDrop, getDrop, listDropsByRoom } from '../db/cable-drops.ts';
import { countsFor } from '../db/counts.ts';
import { duplicateRoom } from '../db/duplicate.ts';
import { listItemNamesInProperty, listItemsByRoom } from '../db/items.ts';
import { propertyIdOf, pathForRoom } from '../db/paths.ts';
import { createRack, getRack, listRacksByRoom } from '../db/racks.ts';
import { createRoom, getRoom, listSubRooms, updateRoom } from '../db/rooms.ts';
import { clientTree } from '../db/tree.ts';
import { conflict, notFound } from '../http/errors.ts';
import {
  assertFresh,
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { type EditAction, logChange, logCreate, logEdit, removeNode } from './history.ts';
import {
  assertItemFitsContainer,
  assertRoomFloor,
  clientIdOfProperty,
  roomAndClient,
  saveItem,
} from './rules.ts';
import { assertDropEnds, assertRunLink, syncRunLink } from './run-links.ts';
import type { CableDrop, CableDropInput } from '../../shared/schemas/cable-drop.ts';
import type { RoomDetail } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const roomRoutes = new Hono<AppEnv>();

/** A run judged before it exists: the id and stamps it will not have yet. */
const PENDING_DROP_ID = '00000000-0000-4000-8000-00000000d0d0';
const STAMPS = { sortOrder: 0, createdAt: '', updatedAt: '' };

roomRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const room = await getRoom(c.env.DB, id);
  const path = await pathForRoom(c.env.DB, id);
  if (room === null || path === null) {
    throw notFound('Room');
  }
  const [rooms, racks, items, drops] = await Promise.all([
    listSubRooms(c.env.DB, id),
    listRacksByRoom(c.env.DB, id),
    listItemsByRoom(c.env.DB, id),
    listDropsByRoom(c.env.DB, id),
  ]);
  const body: RoomDetail = { room, rooms, racks, items, drops, path };
  setEtag(c, room.updatedAt);
  return c.json(body);
});

/** Apply an edit to a room; a revert comes through here too, recorded as one. */
export async function patchRoom(
  c: Context<AppEnv>,
  id: string,
  patch: RoomPatch,
  action: EditAction = 'updated',
): Promise<Room> {
  const existing = await getRoom(c.env.DB, id);
  if (existing === null) {
    throw notFound('Room');
  }
  if ('floorId' in patch) {
    await assertRoomFloor(c.env.DB, existing.propertyId, patch.floorId ?? null);
  }
  const room = await orStale(
    await updateRoom(c.env.DB, id, patch, ifMatch(c)),
    async () => await getRoom(c.env.DB, id),
  );
  await logEdit(c, 'room', existing, patch, action);
  return room;
}

roomRoutes.patch('/:id', async (c) => {
  const room = await patchRoom(c, c.req.param('id'), await parseJsonBody(c, roomPatchSchema));
  return c.json({ room });
});

roomRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getRoom(c.env.DB, id));
  if (!(await removeNode(c, 'room', id))) {
    throw notFound('Room');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

roomRoutes.get('/:id/counts', async (c) => {
  const id = c.req.param('id');
  if ((await getRoom(c.env.DB, id)) === null) {
    throw notFound('Room');
  }
  return c.json(await countsFor(c.env.DB, 'room', id));
});

roomRoutes.post('/:id/rooms', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, roomInputSchema);
  const parent = await getRoom(c.env.DB, id);
  if (parent === null) {
    throw notFound('Room');
  }
  const replay = await replayedCreate(given, input, async (at) => await getRoom(c.env.DB, at), {
    propertyId: parent.propertyId,
    parentRoomId: parent.id,
  });
  if (replay !== null) {
    return c.json({ room: replay });
  }
  await assertRoomFloor(c.env.DB, parent.propertyId, input.floorId);
  const room = await createRoom(c.env.DB, parent.propertyId, parent.id, input, given ?? undefined);
  await logCreate(c, 'room', room.id, 'Room');
  return c.json({ room }, HTTP_STATUS.CREATED);
});

roomRoutes.post('/:id/racks', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, rackInputSchema);
  if ((await getRoom(c.env.DB, id)) === null) {
    throw notFound('Room');
  }
  const replay = await replayedCreate(given, input, async (at) => await getRack(c.env.DB, at), {
    roomId: id,
  });
  if (replay !== null) {
    return c.json({ rack: replay });
  }
  const rack = await createRack(c.env.DB, id, input, given ?? undefined);
  await logCreate(c, 'rack', rack.id, 'Rack');
  return c.json({ rack }, HTTP_STATUS.CREATED);
});

roomRoutes.post('/:id/items', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, itemInputSchema);
  if ((await getRoom(c.env.DB, id)) === null) {
    throw notFound('Room');
  }
  assertItemFitsContainer(input.type, input.details, { roomId: id });
  const propertyId = await propertyIdOf(c.env.DB, 'room', id);
  if (propertyId === null) {
    throw notFound('Room');
  }
  return await saveItem(c, { roomId: id }, propertyId, input, given);
});

/** A copy of the room beside it: sub-rooms, racks, items, and drops; no photos or links. */
roomRoutes.post('/:id/duplicate', async (c) => {
  const id = c.req.param('id');
  const room = await getRoom(c.env.DB, id);
  if (room === null) {
    throw notFound('Room');
  }
  assertFresh(ifMatch(c), room);
  const clientId = await clientIdOfProperty(c.env.DB, room.propertyId);
  const tree = clientId === null ? null : await clientTree(c.env.DB, clientId);
  const property = tree?.properties.find((entry) => entry.property.id === room.propertyId);
  const subtree = property === undefined ? undefined : findRoomTree(property.rooms, id);
  if (subtree === undefined) {
    throw notFound('Room');
  }
  const names = await listItemNamesInProperty(c.env.DB, room.propertyId);
  const copy = await duplicateRoom(c.env.DB, room.propertyId, room.parentRoomId, subtree, names);
  await logChange(c, {
    action: 'duplicated',
    type: 'room',
    id: copy.id,
    summary: `Copied from ${room.name}`,
  });
  return c.json({ room: copy }, HTTP_STATUS.CREATED);
});

/**
 * The rules a new run in `room` must pass before it is saved: both ends in
 * the property on free ports, and a link it would stand for allowed. The
 * batch route (drop-batch.ts) checks every run of a batch this way first,
 * so a refused run leaves nothing half-made.
 */
export async function assertNewDrop(
  db: D1Database,
  room: Room,
  input: CableDropInput,
): Promise<void> {
  // A typed cable ID must be free of every other run in the property; a blank
  // one is filled by createDrop, so there is nothing to check.
  if (input.cableId.trim() !== '' && (await cableIdTaken(db, room.propertyId, input.cableId))) {
    throw conflict(`The cable ID ${input.cableId.trim()} is already used in this property`);
  }
  await assertDropEnds(db, room.propertyId, input);
  await assertRunLink(db, {
    ...input,
    identifier: input.identifier ?? '',
    id: PENDING_DROP_ID,
    roomId: room.id,
    ...STAMPS,
  });
}

/** Save a run that has passed `assertNewDrop`: the row, its history entry, and the link it stands for. */
export async function saveDrop(
  c: Context<AppEnv>,
  room: Room,
  clientId: string,
  input: CableDropInput,
  id?: string,
): Promise<CableDrop> {
  const drop = await createDrop(c.env.DB, room.id, input, id);
  await logCreate(c, 'drop', drop.id, 'Cable run');
  await syncRunLink(c, clientId, drop);
  return drop;
}

roomRoutes.post('/:id/drops', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, cableDropInputSchema);
  const { room, clientId } = await roomAndClient(c.env.DB, id);
  const replay = await replayedCreate(given, input, async (at) => await getDrop(c.env.DB, at), {
    roomId: id,
  });
  if (replay !== null) {
    return c.json({ drop: replay });
  }
  await assertNewDrop(c.env.DB, room, input);
  const drop = await saveDrop(c, room, clientId, input, given ?? undefined);
  return c.json({ drop }, HTTP_STATUS.CREATED);
});
