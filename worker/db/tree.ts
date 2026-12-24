// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { listDropsByClient } from './cable-drops.ts';
import { getClient } from './clients.ts';
import { listItemsByClient } from './items.ts';
import { listFloorsByClient } from './plan-floors.ts';
import { listPortGroupsByClient } from './port-groups.ts';
import { listPropertiesByClient } from './properties.ts';
import { listRacksByClient } from './racks.ts';
import { listRoomsByClient } from './rooms.ts';
import { listStacksByClient } from './switch-stacks.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Rack } from '../../shared/schemas/rack.ts';
import type { ClientTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { Room } from '../../shared/schemas/room.ts';

// The whole tree of one client in a handful of queries, assembled in memory. Rows
// arrive already sorted, and the grouping below preserves that order.

function groupBy<T>(rows: readonly T[], key: (row: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === null) {
      continue;
    }
    const group = groups.get(k);
    if (group === undefined) {
      groups.set(k, [row]);
    } else {
      group.push(row);
    }
  }
  return groups;
}

export async function clientTree(db: D1Database, clientId: string): Promise<ClientTree | null> {
  const client = await getClient(db, clientId);
  if (client === null) {
    return null;
  }
  const [properties, rooms, racks, items, drops, portGroups, floors, stacks] = await Promise.all([
    listPropertiesByClient(db, clientId),
    listRoomsByClient(db, clientId),
    listRacksByClient(db, clientId),
    listItemsByClient(db, clientId),
    listDropsByClient(db, clientId),
    listPortGroupsByClient(db, clientId),
    listFloorsByClient(db, clientId),
    listStacksByClient(db, clientId),
  ]);

  const topRoomsByProperty = groupBy(
    rooms.filter((room) => room.parentRoomId === null),
    (room) => room.propertyId,
  );
  const subRoomsByParent = groupBy(rooms, (room) => room.parentRoomId);
  const racksByRoom = groupBy(racks, (rack) => rack.roomId);
  const itemsByRoom = groupBy(items, (item) => item.roomId);
  const itemsByRack = groupBy(items, (item) => item.rackId);
  const dropsByRoom = groupBy(drops, (drop) => drop.roomId);
  // A room sits on a floor, so the tree carries its property's floors and the
  // rooms list can head one group per floor without a second read.
  const floorsByProperty = groupBy(floors, (floor) => floor.propertyId);

  const buildRoom = (room: Room): RoomTree => ({
    room,
    rooms: (subRoomsByParent.get(room.id) ?? []).map((room) => buildRoom(room)),
    racks: (racksByRoom.get(room.id) ?? []).map((rack: Rack) => ({
      rack,
      items: itemsByRack.get(rack.id) ?? ([] as Item[]),
    })),
    items: itemsByRoom.get(room.id) ?? [],
    drops: dropsByRoom.get(room.id) ?? ([] as CableDrop[]),
  });

  return {
    client,
    properties: properties.map((property) => ({
      property,
      rooms: (topRoomsByProperty.get(property.id) ?? []).map((room) => buildRoom(room)),
      floors: floorsByProperty.get(property.id) ?? [],
    })),
    portGroups,
    stacks,
  };
}
