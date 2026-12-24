// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { copyName } from '../../shared/item-names.ts';
import { createDrop } from './cable-drops.ts';
import { createItem, type ItemContainer } from './items.ts';
import { createRack } from './racks.ts';
import { createRoom } from './rooms.ts';
import type { Item, ItemInput } from '../../shared/schemas/item.ts';
import type { Rack } from '../../shared/schemas/rack.ts';
import type { RoomTree } from '../../shared/schemas/responses.ts';
import type { Room } from '../../shared/schemas/room.ts';

// Copies of nodes: an item (with what its shelf holds), a rack (with its
// items), a room (with sub-rooms, racks, items, and drops). Copies get
// fresh names ("Switch 3" for a generated name, "Core (copy)" otherwise;
// rooms and racks always "(copy)"), no photos, and no links: a link holds
// a port or a run, and a copy must not take them twice. A copied drop
// forgets which device it came from for the same reason.

function itemInput(item: Item, name: string, parentItemId: string | null): ItemInput {
  return {
    type: item.type,
    name,
    make: item.make,
    model: item.model,
    serial: item.serial,
    ipAddress: item.ipAddress,
    macAddress: item.macAddress,
    // A copy keeps every MAC the way it keeps the main one: it is the twin in
    // the next closet, and whoever copies it types the new addresses in.
    extraMacs: item.extraMacs,
    firmware: item.firmware,
    locationNote: item.locationNote,
    // The lifecycle is copied as it stands, status included: a copy of a
    // spare is another spare, and a copy of an installed device is usually
    // its twin in the next closet. Whoever copies a planned one edits the copy.
    status: item.status,
    purchasedOn: item.purchasedOn,
    installedOn: item.installedOn,
    warrantyEnds: item.warrantyEnds,
    supportEnds: item.supportEnds,
    supplier: item.supplier,
    orderRef: item.orderRef,
    details: item.details,
    extras: item.extras,
    units: item.units,
    parentItemId,
    // A copy does not hang off a port: a port carries one child, and the copy
    // must not take the original's place on it (the same reason it takes no
    // links). Whoever copies a child device re-hangs the copy.
    portParentItemId: null,
    portParentPort: null,
    // A copy keeps the original's rack face and depth.
    face: item.face,
    fullDepth: item.fullDepth,
  };
}

/**
 * Copy `items` into `container`, holders first so what they held can go
 * inside the copies. `names` is every item name at the property; the names
 * given out are appended so a batch never repeats one.
 */
async function copyItems(
  db: D1Database,
  items: readonly Item[],
  container: ItemContainer,
  names: string[],
): Promise<Item[]> {
  const copies = new Map<string, string>();
  const out: Item[] = [];
  const nameFor = (item: Item): string => {
    const name = copyName(item.type, item.name, names);
    names.push(name);
    return name;
  };
  for (const item of items.filter((entry) => entry.parentItemId === null)) {
    const created = await createItem(db, container, itemInput(item, nameFor(item), null));
    copies.set(item.id, created.id);
    out.push(created);
  }
  if ('rackId' in container) {
    for (const item of items.filter((entry) => entry.parentItemId !== null)) {
      const parent = copies.get(item.parentItemId ?? '');
      if (parent !== undefined) {
        out.push(
          await createItem(
            db,
            { rackId: container.rackId, parentItemId: parent },
            itemInput(item, nameFor(item), parent),
          ),
        );
      }
    }
  }
  return out;
}

/** A copy of `item` beside it, holding copies of `contents` when it is a shelf or drawer. */
export async function duplicateItem(
  db: D1Database,
  item: Item,
  contents: readonly Item[],
  names: string[],
): Promise<Item> {
  const container: ItemContainer =
    item.roomId === null
      ? { rackId: item.rackId ?? '', parentItemId: item.parentItemId }
      : { roomId: item.roomId };
  const name = copyName(item.type, item.name, names);
  names.push(name);
  const copy = await createItem(db, container, itemInput(item, name, item.parentItemId));
  if (item.rackId !== null && contents.length > 0) {
    for (const held of contents) {
      const heldName = copyName(held.type, held.name, names);
      names.push(heldName);
      await createItem(
        db,
        { rackId: item.rackId, parentItemId: copy.id },
        itemInput(held, heldName, copy.id),
      );
    }
  }
  return copy;
}

/** A copy of `rack` in the same room with copies of everything mounted in it. */
export async function duplicateRack(
  db: D1Database,
  rack: Rack,
  items: readonly Item[],
  names: string[],
): Promise<Rack> {
  const copy = await createRack(db, rack.roomId, {
    name: `${rack.name} (copy)`,
    depth: rack.depth,
    mountType: rack.mountType,
    kind: rack.kind,
    role: rack.role,
    units: rack.units,
    numbering: rack.numbering,
  });
  await copyItems(db, items, { rackId: copy.id }, names);
  return copy;
}

/** A copy of the room subtree beside the original, drops included (origins dropped). */
export async function duplicateRoom(
  db: D1Database,
  propertyId: string,
  parentRoomId: string | null,
  tree: RoomTree,
  names: string[],
): Promise<Room> {
  const copy = await createRoom(db, propertyId, parentRoomId, {
    name: `${tree.room.name} (copy)`,
    spaceType: tree.room.spaceType,
    // The copy stands on the same floor as the original; both the floor it is
    // filed on and the free-text label are carried across.
    floorId: tree.room.floorId,
    floor: tree.room.floor,
  });
  await copyItems(db, tree.items, { roomId: copy.id }, names);
  for (const rack of tree.racks) {
    const rackCopy = await createRack(db, copy.id, {
      name: rack.rack.name,
      depth: rack.rack.depth,
      mountType: rack.rack.mountType,
      kind: rack.rack.kind,
      role: rack.rack.role,
      units: rack.rack.units,
      numbering: rack.rack.numbering,
    });
    await copyItems(db, rack.items, { rackId: rackCopy.id }, names);
  }
  for (const drop of tree.drops) {
    await createDrop(db, copy.id, {
      // The copy is a run of its own; createDrop gives it a fresh cable ID so
      // it never clashes with the run it was copied from.
      cableId: '',
      label: drop.label,
      lengthValue: drop.lengthValue,
      lengthUnit: drop.lengthUnit,
      cableType: drop.cableType,
      terminationType: drop.terminationType,
      fromLocationText: drop.fromLocationText,
      fromNode: null,
      toNode: null,
      color: drop.color,
      status: drop.status,
      // The copy is a run of its own, not yet pulled or tested.
      testedOn: null,
      testResult: '',
      measuredLength: null,
    });
  }
  for (const sub of tree.rooms) {
    await duplicateRoom(db, propertyId, copy.id, sub, names);
  }
  return copy;
}
