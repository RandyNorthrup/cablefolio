// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  indexClient,
  portCapacity,
  usedPorts,
  validateConnection,
} from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { nextItemName } from '../../shared/item-names.ts';
import {
  detailsSchemaFor,
  isContainer,
  isRackOnly,
  ITEM_TYPE_DEFINITIONS,
  type ItemType,
} from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { plural } from '../../shared/plural.ts';
import { portGroupProblem } from '../../shared/port-groups.ts';
import { powerFeedRefusal } from '../../shared/power.ts';
import { type FacePlacement, rackFaceProblem } from '../../shared/rack-face.ts';
import { macClash } from '../../shared/schemas/item.ts';
import { stackRefusal } from '../../shared/switch-stacks.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { createItem, getItem, listItemNamesInProperty, listItemsByRack } from '../db/items.ts';
import { owningPlaceOf } from '../db/ownership.ts';
import { pathForProperty, propertyIdOf } from '../db/paths.ts';
import { floorOfProperty } from '../db/plan-floors.ts';
import { listPortGroupsByClient } from '../db/port-groups.ts';
import { listPowerFeedsByClient } from '../db/power.ts';
import { getRack } from '../db/racks.ts';
import { getRoom } from '../db/rooms.ts';
import { listStacksByClient } from '../db/switch-stacks.ts';
import { clientTree } from '../db/tree.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { replayedCreate } from '../http/preconditions.ts';
import { logCreate } from './history.ts';
import type { DropOrigin } from '../../shared/schemas/cable-drop.ts';
import type { ConnectionInput } from '../../shared/schemas/connection.ts';
import type { Item, ItemInput, ItemPatch } from '../../shared/schemas/item.ts';
import type { PortGroupInput } from '../../shared/schemas/port-group.ts';
import type { PowerFeedInput } from '../../shared/schemas/power.ts';
import type { Room } from '../../shared/schemas/room.ts';
import type { SwitchStackInput } from '../../shared/schemas/switch-stack.ts';
import type { AppEnv } from '../app-env.ts';
import type { ItemContainer } from '../db/items.ts';
import type { Context } from 'hono';

// Rules the schemas alone cannot express because they depend on other rows:
// rack-only parts never sit directly in a room, `details` must match the
// item's type, and a drop origin or item destination must live in the same
// property as the thing being placed.

/** Throws a 400 when the type/container pairing or the details are wrong. */
export function assertItemFitsContainer(
  type: ItemType,
  details: unknown,
  container: ItemContainer,
): void {
  if ('roomId' in container && isRackOnly(type)) {
    throw invalid(`${ITEM_TYPE_DEFINITIONS[type].label} can only be placed in a rack`);
  }
  const result = z.safeParse(detailsSchemaFor(type), details);
  if (!result.success) {
    const first = result.error.issues[0];
    const where =
      first === undefined ? '' : ` (${first.path.map(String).join('.')}: ${first.message})`;
    throw invalid(
      `Details do not match a ${midSentence(ITEM_TYPE_DEFINITIONS[type].label)}${where}`,
    );
  }
}

/**
 * The name an item is saved with: what was typed, or, when blank, the next
 * generated name for its type at that property (shared/item-names.ts).
 */
export async function resolveItemName(
  db: D1Database,
  propertyId: string,
  type: ItemType,
  requested: string,
  excludeId?: string,
): Promise<string> {
  if (requested.trim() !== '') {
    return requested;
  }
  return nextItemName(type, await listItemNamesInProperty(db, propertyId, excludeId));
}

/**
 * The device a create makes, or the one already sitting at the client id it
 * was given. A room and a rack make an item the same way once their own
 * rules have passed — the replay check, the generated name, the insert — so
 * the sequence is written once here. `created` is false for a replay, which
 * the route answers 200 rather than 201 and records nothing for.
 */
async function createOrReplayItem(
  db: D1Database,
  container: ItemContainer,
  propertyId: string,
  input: ItemInput,
  given: string | null,
  beforeCreate: (() => Promise<void>) | undefined,
): Promise<{ readonly item: Item; readonly created: boolean }> {
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getItem(db, at),
    {
      propertyId,
      roomId: 'roomId' in container ? container.roomId : null,
      rackId: 'rackId' in container ? container.rackId : null,
      parentItemId: 'rackId' in container ? (container.parentItemId ?? null) : null,
    },
    async (item) => ({
      propertyId: await propertyIdOf(db, 'item', item.id),
      roomId: item.roomId,
      rackId: item.rackId,
      parentItemId: item.parentItemId,
    }),
  );
  if (replay !== null) {
    return { item: replay, created: false };
  }
  await beforeCreate?.();
  const name = await resolveItemName(db, propertyId, input.type, input.name);
  const parentItemId = 'rackId' in container ? (container.parentItemId ?? null) : null;
  const item = await createItem(
    db,
    container,
    { ...input, name, parentItemId },
    given ?? undefined,
  );
  return { item, created: true };
}

/**
 * A device's extra MACs must not repeat its main one: the same port written
 * down twice reads as two. The form refuses it before sending; this is the same
 * rule for a create and for an edit's merged state.
 */
export function assertDistinctMacs(
  macAddress: string,
  extraMacs: readonly { readonly mac: string }[],
): void {
  const clash = macClash(macAddress, extraMacs);
  if (clash !== null) {
    throw invalid(clash);
  }
}

/**
 * Save a device in a room or a rack and answer for it: 201 with the new
 * device and an entry in the history, or 200 with the one already sitting at
 * the client id a replayed create asked for, which was recorded the first
 * time. Both routes end this way, so the ending is written once.
 */
export async function saveItem(
  c: Context<AppEnv>,
  container: ItemContainer,
  propertyId: string,
  input: ItemInput,
  given: string | null,
  beforeCreate?: () => Promise<void>,
): Promise<Response> {
  assertDistinctMacs(input.macAddress, input.extraMacs ?? []);
  await assertItemReferences(c.env.DB, await clientIdOfProperty(c.env.DB, propertyId), input);
  const { item, created } = await createOrReplayItem(
    c.env.DB,
    container,
    propertyId,
    input,
    given,
    beforeCreate,
  );
  if (!created) {
    return c.json({ item });
  }
  await logCreate(c, 'item', item.id, ITEM_TYPE_DEFINITIONS[item.type].label);
  return c.json({ item }, HTTP_STATUS.CREATED);
}

/**
 * The other records a device names by id — the device it hangs off by a port,
 * the contact it was bought from — must be under the device's own client
 * (`clientId`): an id from another client, or from another organization, is
 * refused as if there were no such record, and is never written into the row. A
 * port parent named in a patch is judged in full by `assertPortParent`.
 */
export async function assertItemReferences(
  db: D1Database,
  clientId: string | null,
  references: {
    readonly portParentItemId?: string | null | undefined;
    readonly supplierContactId?: string | null | undefined;
  },
): Promise<void> {
  const parent = references.portParentItemId ?? null;
  if (parent !== null && (clientId === null || (await clientOfItem(db, parent)) !== clientId)) {
    throw invalid('The device this hangs off does not exist');
  }
  const contact = references.supplierContactId ?? null;
  if (contact === null) {
    return;
  }
  const place = clientId === null ? null : await owningPlaceOf(db, 'contacts', contact);
  if (place?.clientId !== clientId) {
    throw invalid('The supplier contact does not exist');
  }
}

/** The client a property belongs to, or null when the property does not exist. */
export async function clientIdOfProperty(
  db: D1Database,
  propertyId: string,
): Promise<string | null> {
  const path = await pathForProperty(db, propertyId);
  return path?.[0]?.id ?? null;
}

/** The room a route was given and the client it sits under; 404 when either is missing. */
export async function roomAndClient(
  db: D1Database,
  roomId: string,
): Promise<{ room: Room; clientId: string }> {
  const room = await getRoom(db, roomId);
  if (room === null) {
    throw notFound('Room');
  }
  const clientId = await clientIdOfProperty(db, room.propertyId);
  if (clientId === null) {
    throw notFound('Client');
  }
  return { room, clientId };
}

/**
 * Throws a 400 unless the origin exists inside `propertyId` and, when the
 * drop lands on a port, that port exists on the device and is free (a link
 * or another drop may already hold it). `excludeDropId` is the drop being
 * edited, whose own port is not held against it.
 */
export async function assertDropOrigin(
  db: D1Database,
  propertyId: string,
  origin: DropOrigin | null,
  excludeDropId: string | null = null,
  which: 'from' | 'to' = 'from',
): Promise<void> {
  if (origin === null) {
    return;
  }
  const verb = which === 'from' ? 'comes from' : 'goes to';
  const originProperty = await propertyIdOf(db, origin.type, origin.id);
  if (originProperty === null) {
    throw invalid(`The ${origin.type} this run ${verb} does not exist`);
  }
  if (originProperty !== propertyId) {
    throw invalid(
      `A run can only ${which === 'from' ? 'come from' : 'go to'} a location in the same property`,
    );
  }
  if (origin.port === null) {
    return;
  }
  if (origin.type !== 'item') {
    throw invalid('Only a patch panel or switch has ports for a run to land on');
  }
  const item = await getItem(db, origin.id);
  const capacity = item === null ? null : portCapacity(item);
  if (item === null || capacity === null) {
    throw invalid('That device has no numbered ports');
  }
  if (origin.port > capacity) {
    throw invalid(`${item.name} has only ${plural(capacity, 'port', 'ports')}`);
  }
  const clientId = await clientIdOfProperty(db, propertyId);
  const tree = clientId === null ? null : await clientTree(db, clientId);
  if (clientId === null || tree === null) {
    throw invalid('The property has no client');
  }
  const index = indexClient(tree);
  // The link the run being edited carries is remade to match, so it does not hold its port.
  const all = await listConnectionsByClient(db, clientId);
  const connections = all.filter((connection) => connection.dropId !== excludeDropId);
  if (usedPorts(index, connections, item.id, excludeDropId, 'rear').has(origin.port)) {
    throw invalid(`Port ${String(origin.port)} on ${item.name} is already in use`);
  }
}

/** Throws a 400 (with the shared rule's reason) unless the link can be made. */
export async function assertConnection(
  db: D1Database,
  clientId: string,
  input: ConnectionInput,
): Promise<void> {
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    throw invalid('The client does not exist');
  }
  const problem = validateConnection(
    indexClient(tree),
    await listConnectionsByClient(db, clientId),
    input,
  );
  if (problem !== null) {
    throw invalid(problem);
  }
}

/**
 * Throws a 400 unless a LAG or mirror group can be saved on the device: the
 * device must be one of the client's own and have numbered ports, and the
 * shared rule (`portGroupProblem`) must pass — a bond of at least two ports and
 * no monitor, or a mirror with a monitor port distinct from its sources, every
 * port real and named once and not already in another of the device's groups.
 */
export async function assertPortGroup(
  db: D1Database,
  clientId: string,
  input: PortGroupInput,
): Promise<void> {
  const item = await getItem(db, input.itemId);
  if (item === null) {
    throw invalid('That device does not exist');
  }
  const propertyId = await propertyIdOf(db, 'item', input.itemId);
  const owningClient = propertyId === null ? null : await clientIdOfProperty(db, propertyId);
  if (owningClient !== clientId) {
    throw invalid('That device belongs to another client');
  }
  const existing = await listPortGroupsByClient(db, clientId);
  const problem = portGroupProblem(input, portCapacity(item), existing);
  if (problem !== null) {
    throw invalid(problem);
  }
}

/**
 * Throws unless the power feed can be made: a 400 with the rule that
 * refused it (wrong kind of source, another property, an outlet the source
 * does not have), or a 409 when the outlet or the device is already taken.
 */
export async function assertPowerFeed(
  db: D1Database,
  clientId: string,
  input: PowerFeedInput,
): Promise<void> {
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    throw invalid('The client does not exist');
  }
  const refusal = powerFeedRefusal(
    indexClient(tree),
    await listPowerFeedsByClient(db, clientId),
    input,
  );
  if (refusal === null) {
    return;
  }
  throw refusal.kind === 'clash' ? conflict(refusal.reason) : invalid(refusal.reason);
}

/**
 * Throws unless the switch stack can be saved: a 400 with the rule that refused
 * it (not a switch, another property, a position or a switch named twice, not
 * exactly one master), or a 409 when a switch is already in another stack.
 * `stackId` is the stack being edited, if any.
 */
export async function assertStack(
  db: D1Database,
  clientId: string,
  input: SwitchStackInput,
  stackId: string | null,
): Promise<void> {
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    throw invalid('The client does not exist');
  }
  const refusal = stackRefusal(
    indexClient(tree),
    await listStacksByClient(db, clientId),
    input,
    stackId,
  );
  if (refusal === null) {
    return;
  }
  throw refusal.kind === 'clash' ? conflict(refusal.reason) : invalid(refusal.reason);
}

/**
 * Throws a 400 unless `parentItemId` (when given) is a shelf or drawer in
 * `rackId` that can hold an item of `type`: holders do not nest, and an
 * item cannot hold itself.
 */
export async function assertHolder(
  db: D1Database,
  rackId: string,
  parentItemId: string | null | undefined,
  type: ItemType,
  itemId: string | null = null,
): Promise<void> {
  if (parentItemId === null || parentItemId === undefined) {
    return;
  }
  if (isContainer(type)) {
    throw invalid(`${ITEM_TYPE_DEFINITIONS[type].label} cannot go inside a shelf or drawer`);
  }
  if (parentItemId === itemId) {
    throw invalid('A device cannot hold itself');
  }
  const holder = await getItem(db, parentItemId);
  if (holder?.rackId !== rackId || !isContainer(holder.type)) {
    throw invalid('The shelf or drawer must be in the same rack');
  }
}

/** The client an item sits under, or null when it is not placed under one. */
/** The client a device belongs to, or null when there is no such device. */
export async function clientOfItem(db: D1Database, itemId: string): Promise<string | null> {
  const propertyId = await propertyIdOf(db, 'item', itemId);
  return propertyId === null ? null : await clientIdOfProperty(db, propertyId);
}

/**
 * Throws a 400 unless the device an edit hangs `item` off is a real device in
 * the same client, offering that port, that is neither the item itself nor one
 * of the item's own port children — a chain must end. Judged on the merged
 * state, the patch over the stored row, so an edit that names only the port is
 * checked against the device already recorded, and one that names only the
 * device against the port already recorded.
 */
export async function assertPortParent(
  db: D1Database,
  item: Item,
  patch: ItemPatch,
): Promise<void> {
  if (patch.portParentItemId === undefined && patch.portParentPort === undefined) {
    return;
  }
  const parentId =
    patch.portParentItemId === undefined ? item.portParentItemId : patch.portParentItemId;
  const port = patch.portParentPort === undefined ? item.portParentPort : patch.portParentPort;
  if (parentId === null && port === null) {
    return;
  }
  if (parentId === null) {
    throw invalid('A port number needs the device it is on');
  }
  if (port === null) {
    throw invalid('Say which port of the device this hangs off');
  }
  if (parentId === item.id) {
    throw invalid('A device cannot hang off its own port');
  }
  const parent = await getItem(db, parentId);
  if (parent === null) {
    throw invalid('The device this hangs off does not exist');
  }
  const [own, theirs] = await Promise.all([clientOfItem(db, item.id), clientOfItem(db, parentId)]);
  if (own === null || own !== theirs) {
    throw invalid('The device this hangs off must be in the same client');
  }
  const capacity = portCapacity(parent);
  if (capacity === null || capacity < 1) {
    throw invalid(`${parent.name} has no ports to hang a device off`);
  }
  if (port > capacity) {
    throw invalid(`${parent.name} has only ${plural(capacity, 'port', 'ports')}`);
  }
  // Walk up from the parent: reaching this item again would close a loop.
  const seen = new Set<string>([item.id]);
  let ancestor: Item | null = parent;
  while (ancestor !== null) {
    if (seen.has(ancestor.id)) {
      throw invalid('That would hang the device off itself in a loop');
    }
    seen.add(ancestor.id);
    ancestor =
      ancestor.portParentItemId === null ? null : await getItem(db, ancestor.portParentItemId);
  }
}

/**
 * Throws a 400 unless a mounted device may sit where it is going on the rack's
 * rear. A full-depth device occupies both faces, so it blocks a second rear
 * device; a shallow front and a shallow rear device may share the same units.
 * Only the rear is judged, and only when the rack's height is known, so front
 * stacking is left exactly as it was. `excludeItemId` is the item being moved
 * or edited, whose own units are not counted against it.
 */
export async function assertRackFace(
  db: D1Database,
  rackId: string,
  incoming: FacePlacement,
  excludeItemId: string | null = null,
): Promise<void> {
  const rack = await getRack(db, rackId);
  if (rack === null) {
    return;
  }
  const rackItems = await listItemsByRack(db, rackId);
  const others: FacePlacement[] = rackItems
    .filter((item) => item.id !== excludeItemId && item.parentItemId === null)
    .map((item) => ({ units: item.units, face: item.face, fullDepth: item.fullDepth }));
  const problem = rackFaceProblem(rack.units, others, incoming);
  if (problem !== null) {
    throw invalid(problem);
  }
}

/** Throws a 400 unless the destination exists inside `propertyId`. */
export async function assertSameProperty(
  db: D1Database,
  propertyId: string,
  container: ItemContainer,
): Promise<void> {
  const target =
    'roomId' in container
      ? await propertyIdOf(db, 'room', container.roomId)
      : 'rackId' in container
        ? await propertyIdOf(db, 'rack', container.rackId)
        : container.propertyId;
  if (target === null) {
    throw invalid('The destination does not exist');
  }
  if (target !== propertyId) {
    throw invalid('Devices can only move within the same property');
  }
}

/**
 * Throws a 400 unless `floorId` names a floor of `propertyId`. A room sits on a
 * floor of its own property; the foreign key added by migration 0065 can only
 * promise the floor exists, so the check that it is the right property's
 * belongs here, beside the other cross-entity rules. `null` files the room on
 * no floor and is always allowed.
 */
export async function assertRoomFloor(
  db: D1Database,
  propertyId: string,
  floorId: string | null,
): Promise<void> {
  if (floorId !== null && (await floorOfProperty(db, propertyId, floorId)) === null) {
    throw invalid('A room sits on a floor of its own property');
  }
}
