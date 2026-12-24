// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { selectAll, selectOne } from './sql.ts';
import type { DropOriginType } from '../../shared/schemas/cable-drop.ts';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';

// Breadcrumb paths from the client down to a node, and the property a node
// belongs to (used to keep cable-drop origins and item moves inside one
// property). Rooms nest, so their ancestry is walked with a recursive CTE.

interface RoomChainRow {
  id: string;
  name: string;
  identifier: string;
  property_id: string;
}

interface PropertyRow {
  id: string;
  name: string;
  identifier: string;
  client_id: string;
  client_name: string;
  client_identifier: string;
}

/** Ancestors of a room from the top-level room down to the room itself. */
async function roomChain(db: D1Database, roomId: string): Promise<RoomChainRow[]> {
  return await selectAll<RoomChainRow>(
    db
      .prepare(
        `WITH RECURSIVE chain(id, parent_room_id, name, identifier, property_id, depth) AS (
           SELECT id, parent_room_id, name, identifier, property_id, 0 FROM rooms WHERE id = ?1
           UNION ALL
           SELECT r.id, r.parent_room_id, r.name, r.identifier, r.property_id, chain.depth + 1
           FROM rooms r JOIN chain ON r.id = chain.parent_room_id
         )
         SELECT id, name, identifier, property_id FROM chain ORDER BY depth DESC`,
      )
      .bind(roomId),
  );
}

async function propertyWithClient(db: D1Database, propertyId: string): Promise<PropertyRow | null> {
  return await selectOne<PropertyRow>(
    db
      .prepare(
        `SELECT p.id, p.name, p.identifier, p.client_id, c.name AS client_name, c.identifier AS client_identifier
         FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = ?1`,
      )
      .bind(propertyId),
  );
}

function propertyPath(property: PropertyRow): PathEntry[] {
  return [
    {
      type: 'client',
      id: property.client_id,
      name: property.client_name,
      identifier: property.client_identifier,
    },
    { type: 'property', id: property.id, name: property.name, identifier: property.identifier },
  ];
}

export async function pathForProperty(
  db: D1Database,
  propertyId: string,
): Promise<PathEntry[] | null> {
  const property = await propertyWithClient(db, propertyId);
  return property === null ? null : propertyPath(property);
}

export async function pathForRoom(db: D1Database, roomId: string): Promise<PathEntry[] | null> {
  const chain = await roomChain(db, roomId);
  const top = chain[0];
  if (top === undefined) {
    return null;
  }
  const property = await propertyWithClient(db, top.property_id);
  if (property === null) {
    return null;
  }
  return [
    ...propertyPath(property),
    ...chain.map((room): PathEntry => ({
      type: 'room',
      id: room.id,
      name: room.name,
      identifier: room.identifier,
    })),
  ];
}

export async function pathForRack(db: D1Database, rackId: string): Promise<PathEntry[] | null> {
  const rack = await selectOne<{ id: string; name: string; identifier: string; room_id: string }>(
    db.prepare('SELECT id, name, identifier, room_id FROM racks WHERE id = ?1').bind(rackId),
  );
  if (rack === null) {
    return null;
  }
  const roomPath = await pathForRoom(db, rack.room_id);
  return roomPath === null
    ? null
    : [...roomPath, { type: 'rack', id: rack.id, name: rack.name, identifier: rack.identifier }];
}

export async function pathForItem(
  db: D1Database,
  itemId: string,
  seen = new Set<string>(),
): Promise<PathEntry[] | null> {
  if (seen.has(itemId)) {
    throw new Error('The device ancestry contains a cycle');
  }
  seen.add(itemId);
  const item = await selectOne<{
    id: string;
    name: string;
    identifier: string;
    room_id: string | null;
    rack_id: string | null;
    property_id: string;
    parent_item_id: string | null;
    port_parent_item_id: string | null;
    port_parent_port: number | null;
  }>(
    db
      .prepare(
        'SELECT id, name, identifier, room_id, rack_id, property_id, parent_item_id, port_parent_item_id, port_parent_port FROM items WHERE id = ?1',
      )
      .bind(itemId),
  );
  if (item === null) {
    return null;
  }
  const parentItem = item.port_parent_item_id ?? item.parent_item_id;
  if (parentItem !== null) {
    const chain = await pathForItem(db, parentItem, seen);
    if (chain === null) {
      return null;
    }
    const through = chain.map((entry, index) =>
      index === chain.length - 1 && item.port_parent_port !== null
        ? { ...entry, port: item.port_parent_port }
        : entry,
    );
    return [
      ...through,
      { type: 'item', id: item.id, name: item.name, identifier: item.identifier },
    ];
  }
  // An unplaced inventory item hangs straight off its property.
  const parent =
    item.rack_id === null
      ? item.room_id === null
        ? await pathForProperty(db, item.property_id)
        : await pathForRoom(db, item.room_id)
      : await pathForRack(db, item.rack_id);
  return parent === null
    ? null
    : [...parent, { type: 'item', id: item.id, name: item.name, identifier: item.identifier }];
}

export async function pathForDrop(db: D1Database, dropId: string): Promise<PathEntry[] | null> {
  const drop = await selectOne<{ id: string; label: string; identifier: string; room_id: string }>(
    db.prepare('SELECT id, label, identifier, room_id FROM cable_drops WHERE id = ?1').bind(dropId),
  );
  if (drop === null) {
    return null;
  }
  const roomPath = await pathForRoom(db, drop.room_id);
  return roomPath === null
    ? null
    : [...roomPath, { type: 'drop', id: drop.id, name: drop.label, identifier: drop.identifier }];
}

/** The property a room, rack, or item belongs to, or null if it does not exist. */
export async function propertyIdOf(
  db: D1Database,
  type: DropOriginType,
  id: string,
): Promise<string | null> {
  const sql = {
    room: 'SELECT property_id FROM rooms WHERE id = ?1',
    rack: 'SELECT r.property_id FROM racks k JOIN rooms r ON r.id = k.room_id WHERE k.id = ?1',
    item: 'SELECT property_id FROM items WHERE id = ?1',
  }[type];
  const row = await selectOne<{ property_id: string }>(db.prepare(sql).bind(id));
  return row?.property_id ?? null;
}

/** Display name of a room, rack, or item; null if it does not exist. */
export async function nameOf(
  db: D1Database,
  type: DropOriginType | 'property',
  id: string,
): Promise<string | null> {
  const table = { property: 'properties', room: 'rooms', rack: 'racks', item: 'items' }[type];
  const row = await selectOne<{ name: string }>(
    db.prepare(`SELECT name FROM ${table} WHERE id = ?1`).bind(id),
  );
  return row?.name ?? null;
}

/** The client at the top of its own path. */
async function pathForClient(db: D1Database, clientId: string): Promise<PathEntry[] | null> {
  const row = await selectOne<{ id: string; name: string; identifier: string }>(
    db.prepare('SELECT id, name, identifier FROM clients WHERE id = ?1').bind(clientId),
  );
  return row === null
    ? null
    : [{ type: 'client', id: row.id, name: row.name, identifier: row.identifier }];
}

const PATH_OF: Readonly<
  Record<NodeType, (db: D1Database, id: string) => Promise<PathEntry[] | null>>
> = {
  client: pathForClient,
  property: pathForProperty,
  room: pathForRoom,
  rack: pathForRack,
  item: pathForItem,
  drop: pathForDrop,
};

/** The path from the client down to any node, or null when it does not exist. */
export async function pathFor(
  db: D1Database,
  type: NodeType,
  id: string,
): Promise<PathEntry[] | null> {
  return await PATH_OF[type](db, id);
}
