// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type Completeness, scoreProperty } from '../../shared/completeness.ts';
import { listContacts } from './contacts.ts';
import { getSealedCredentials } from './credentials.ts';
import { listItemsByProperty } from './items.ts';
import { selectAll } from './sql.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { RoomTree } from '../../shared/schemas/responses.ts';

// The facts a property's documentation score needs beyond its tree
// (shared/completeness.ts): which of its devices have a current photo, which of
// its rooms are outlined on one of its drawn floor plans, how many contacts it
// has, whether access codes are sealed for it, and which of its devices are in
// no room or rack. Each is one read; the tree itself comes from the caller,
// which already holds it (the route reads the client's tree, the report has it
// loaded).

/** Ids of the property's devices with at least one current photo. */
async function photographedItems(db: D1Database, propertyId: string): Promise<Set<string>> {
  const rows = await selectAll<{ node_id: string }>(
    db
      .prepare(
        `SELECT DISTINCT node_id FROM photos
         WHERE archived_at IS NULL AND node_type = 'item'
           AND node_id IN (SELECT id FROM items WHERE property_id = ?1)`,
      )
      .bind(propertyId),
  );
  return new Set(rows.map((row) => row.node_id));
}

/** Ids of the property's rooms outlined on one of its floors' drawn plans. */
async function roomsOnPlans(db: D1Database, propertyId: string): Promise<Set<string>> {
  const rows = await selectAll<{ node_id: string }>(
    db
      .prepare(
        `SELECT DISTINCT s.node_id FROM plan_shapes s
         JOIN floors f ON f.id = s.floor_id
         WHERE f.property_id = ?1 AND s.kind = 'room' AND s.node_type = 'room'`,
      )
      .bind(propertyId),
  );
  return new Set(rows.map((row) => row.node_id));
}

/** A property's documentation score, from its tree and the facts read here. */
export async function propertyCompleteness(
  db: D1Database,
  property: Property,
  rooms: readonly RoomTree[],
): Promise<Completeness> {
  const [contacts, sealed, items, photographed, onPlan] = await Promise.all([
    listContacts(db, 'property', property.id),
    getSealedCredentials(db, property.id, 'property_access'),
    listItemsByProperty(db, property.id),
    photographedItems(db, property.id),
    roomsOnPlans(db, property.id),
  ]);
  return scoreProperty({
    property,
    accessCodes: sealed !== null,
    contacts: contacts.length,
    rooms,
    unplaced: items.filter((item) => item.roomId === null && item.rackId === null),
    photographed,
    onPlan,
  });
}
