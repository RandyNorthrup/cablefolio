// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { brokenLinks, indexClient } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  itemMoveSchema,
  type ItemPatch,
  itemPatchSchema,
  type Item,
} from '../../shared/schemas/item.ts';
import { deleteConnection, listConnectionsByClient } from '../db/connections.ts';
import { countsFor } from '../db/counts.ts';
import { getSealedCredentials } from '../db/credentials.ts';
import { duplicateItem } from '../db/duplicate.ts';
import {
  getItem,
  type ItemContainer,
  listDistinctMakes,
  listItemNamesInProperty,
  listItemsByRack,
  moveItem,
  updateItem,
} from '../db/items.ts';
import { nameOf, pathForItem, propertyIdOf } from '../db/paths.ts';
import { scopedPrepare } from '../db/scope.ts';
import { clientTree } from '../db/tree.ts';
import { estateScope } from '../http/client-scope.ts';
import { invalid, notFound } from '../http/errors.ts';
import {
  assertFresh,
  assertFreshBefore,
  ifMatch,
  orStale,
  setEtag,
} from '../http/preconditions.ts';
import { parseJsonBody } from '../http/validate.ts';
import { reconcileDeviceLinks } from './device-change.ts';
import { type EditAction, logChange, logEdit, removeNode } from './history.ts';
import {
  assertDistinctMacs,
  assertHolder,
  assertItemFitsContainer,
  assertItemReferences,
  assertPortParent,
  clientOfItem,
  assertRackFace,
  assertSameProperty,
  clientIdOfProperty,
  resolveItemName,
} from './rules.ts';
import type { ItemDetail } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const itemRoutes = new Hono<AppEnv>();

// Manufacturers already used, for the make field's datalist. Registered before
// `/:id` so "makes" is not read as an item id.
itemRoutes.get('/makes', async (c) =>
  c.json({ makes: await listDistinctMakes(scopedPrepare(c.env.DB, estateScope(c))) }),
);

itemRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const item = await getItem(c.env.DB, id);
  const path = await pathForItem(c.env.DB, id);
  if (item === null || path === null) {
    throw notFound('Device');
  }
  const sealed = await getSealedCredentials(c.env.DB, id);
  const body: ItemDetail = {
    item,
    path,
    credentials:
      sealed === null
        ? { stored: false, updatedAt: null }
        : { stored: true, updatedAt: sealed.updatedAt },
  };
  setEtag(c, item.updatedAt);
  return c.json(body);
});

/** What an edit to a device answers: the device, and the links and feeds the change no longer allowed. */
interface ItemPatched {
  readonly item: Item;
  readonly brokenLinks: number;
  readonly brokenFeeds: number;
}

/**
 * Apply an edit to a device through every rule the edit form is held to; a
 * revert comes through here too, recorded as one.
 */
export async function patchItem(
  c: Context<AppEnv>,
  id: string,
  patch: ItemPatch,
  action: EditAction = 'updated',
): Promise<ItemPatched> {
  const existing = await getItem(c.env.DB, id);
  if (existing === null) {
    throw notFound('Device');
  }
  const type = patch.type ?? existing.type;
  const details = patch.details ?? existing.details;
  const container: ItemContainer =
    existing.rackId === null ? { roomId: existing.roomId ?? '' } : { rackId: existing.rackId };
  assertItemFitsContainer(type, details, container);
  assertDistinctMacs(
    patch.macAddress ?? existing.macAddress,
    patch.extraMacs ?? existing.extraMacs,
  );
  // The holder and the port parent are judged on the merged state — the edit
  // over the stored row — the same way the type and details are above, so a
  // patch cannot name a shelf in another rack, a shelf for a room item, or a
  // device it may not hang off.
  const parentItemId =
    patch.parentItemId === undefined ? existing.parentItemId : patch.parentItemId;
  if (existing.rackId === null) {
    if (parentItemId !== null) {
      throw invalid('Only a device in a rack can sit in a shelf or drawer');
    }
  } else {
    await assertHolder(c.env.DB, existing.rackId, parentItemId, type, id);
  }
  await assertPortParent(c.env.DB, existing, patch);
  await assertItemReferences(c.env.DB, await clientOfItem(c.env.DB, id), {
    supplierContactId: patch.supplierContactId,
  });
  // Changing a mounted device's face or depth is checked against the rear rule.
  if (
    existing.rackId !== null &&
    existing.parentItemId === null &&
    (patch.face !== undefined || patch.fullDepth !== undefined)
  ) {
    await assertRackFace(
      c.env.DB,
      existing.rackId,
      {
        units: patch.units ?? existing.units,
        face: patch.face ?? existing.face,
        fullDepth: patch.fullDepth ?? existing.fullDepth,
      },
      existing.id,
    );
  }
  let resolved = patch;
  if (patch.name?.trim() === '') {
    const propertyId = await propertyIdOf(c.env.DB, 'item', id);
    if (propertyId === null) {
      throw invalid('The device has no property');
    }
    resolved = { ...patch, name: await resolveItemName(c.env.DB, propertyId, type, '', id) };
  }
  const item = await orStale(
    await updateItem(c.env.DB, id, resolved, ifMatch(c)),
    async () => await getItem(c.env.DB, id),
  );
  await logEdit(c, 'item', existing, resolved, action);
  // What still fits the changed device stays; the rest goes, and is counted.
  const propertyId = await propertyIdOf(c.env.DB, 'item', id);
  const clientId = propertyId === null ? null : await clientIdOfProperty(c.env.DB, propertyId);
  const reconciled =
    clientId === null ? { links: 0, feeds: 0 } : await reconcileDeviceLinks(c, clientId, item);
  return { item, brokenLinks: reconciled.links, brokenFeeds: reconciled.feeds };
}

itemRoutes.patch('/:id', async (c) =>
  c.json(await patchItem(c, c.req.param('id'), await parseJsonBody(c, itemPatchSchema))),
);

itemRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getItem(c.env.DB, id));
  if (!(await removeNode(c, 'item', id))) {
    throw notFound('Device');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

itemRoutes.get('/:id/counts', async (c) => {
  const id = c.req.param('id');
  if ((await getItem(c.env.DB, id)) === null) {
    throw notFound('Device');
  }
  return c.json(await countsFor(c.env.DB, 'item', id));
});

/** The item behind `:id` and the property it belongs to, or the right 4xx. */
async function locate(
  c: Context<AppEnv>,
): Promise<{ id: string; existing: Item; propertyId: string }> {
  const id = c.req.param('id') ?? '';
  const existing = await getItem(c.env.DB, id);
  if (existing === null) {
    throw notFound('Device');
  }
  const propertyId = await propertyIdOf(c.env.DB, 'item', id);
  if (propertyId === null) {
    throw invalid('The device has no property');
  }
  return { id, existing, propertyId };
}

interface Place {
  readonly roomId?: string | null | undefined;
  readonly rackId?: string | null | undefined;
  readonly parentItemId?: string | null | undefined;
}

/** "Rack A (Shelf 1)" or "Closet": where an item sits. */
async function placeName(db: D1Database, place: Place): Promise<string> {
  if (place.rackId !== undefined && place.rackId !== null) {
    const rack = (await nameOf(db, 'rack', place.rackId)) ?? 'a rack';
    const holder =
      place.parentItemId === undefined || place.parentItemId === null
        ? null
        : await nameOf(db, 'item', place.parentItemId);
    return holder === null ? rack : `${rack} (${holder})`;
  }
  return (await nameOf(db, 'room', place.roomId ?? '')) ?? 'a room';
}

/** "From Closet to Rack A; 2 links removed; port labels reset". */
async function describeMove(
  db: D1Database,
  from: Place,
  to: Place,
  broken: number,
  resetPorts: boolean,
): Promise<string> {
  const parts = [`From ${await placeName(db, from)} to ${await placeName(db, to)}`];
  if (broken > 0) {
    parts.push(`${String(broken)} ${broken === 1 ? 'link' : 'links'} removed`);
  }
  if (resetPorts) {
    parts.push('port labels reset');
  }
  return parts.join('; ');
}

itemRoutes.post('/:id/move', async (c) => {
  const { resetPorts = false, ...destination } = await parseJsonBody(c, itemMoveSchema);
  const { id, existing, propertyId } = await locate(c);
  await assertSameProperty(c.env.DB, propertyId, destination);
  assertItemFitsContainer(existing.type, existing.details, destination);
  if ('rackId' in destination) {
    await assertHolder(c.env.DB, destination.rackId, destination.parentItemId, existing.type, id);
    // A device moved onto a rack keeps its face and depth; the rear rule is
    // checked at the destination, unless it is going inside a shelf or drawer.
    if (destination.parentItemId === null || destination.parentItemId === undefined) {
      await assertRackFace(
        c.env.DB,
        destination.rackId,
        { units: existing.units, face: existing.face, fullDepth: existing.fullDepth },
        id,
      );
    }
  }
  const moved = await orStale(
    await moveItem(c.env.DB, id, destination, ifMatch(c)),
    async () => await getItem(c.env.DB, id),
  );
  // Links the new place no longer allows go with the move; the reply says how many.
  const clientId = await clientIdOfProperty(c.env.DB, propertyId);
  const tree = clientId === null ? null : await clientTree(c.env.DB, clientId);
  let broken = 0;
  if (clientId !== null && tree !== null) {
    const gone = brokenLinks(
      indexClient(tree),
      await listConnectionsByClient(c.env.DB, clientId),
      id,
    );
    for (const link of gone) {
      await deleteConnection(c.env.DB, link.id);
    }
    broken = gone.length;
  }
  await logChange(c, {
    action: 'moved',
    type: 'item',
    id,
    summary: await describeMove(c.env.DB, existing, destination, broken, resetPorts),
  });
  if (!resetPorts) {
    return c.json({ item: moved, brokenLinks: broken });
  }
  // A device in a new place is usually patched afresh: forget the labels
  // (the port count and everything else stay).
  const { ports: _ports, ...details } = moved.details;
  return c.json({ item: await updateItem(c.env.DB, id, { details }), brokenLinks: broken });
});

/** A copy beside the original, with what its shelf holds; no photos, no links. */
itemRoutes.post('/:id/duplicate', async (c) => {
  const { id, existing, propertyId } = await locate(c);
  assertFresh(ifMatch(c), existing);
  const rackItems =
    existing.rackId === null ? [] : await listItemsByRack(c.env.DB, existing.rackId);
  const contents = rackItems.filter((entry) => entry.parentItemId === id);
  const names = await listItemNamesInProperty(c.env.DB, propertyId);
  const copy = await duplicateItem(c.env.DB, existing, contents, names);
  await logChange(c, {
    action: 'duplicated',
    type: 'item',
    id: copy.id,
    summary: `Copied from ${existing.name}`,
  });
  return c.json({ item: copy }, HTTP_STATUS.CREATED);
});
