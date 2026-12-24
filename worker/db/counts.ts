// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { selectOne } from './sql.ts';
import type { CascadeCounts } from '../../shared/schemas/responses.ts';

// What a delete would take with it, shown before confirming. The subtree
// definition is shared with the cascade delete (scope.ts); the node itself
// is not counted, only what is beneath it. Photos are counted so the
// confirm can say how many will be archived; already-archived ones are
// left out, since the delete leaves them as they are. Checklists hang off
// properties, so only a client or property delete takes any.

interface CountRow {
  rooms: number;
  racks: number;
  items: number;
  drops: number;
  photos: number;
  checklists: number;
}

const EMPTY: CountRow = { rooms: 0, racks: 0, items: 0, drops: 0, photos: 0, checklists: 0 };

/** The subtree sets include the anchor node for these types; it is subtracted. */
const SELF_COLUMN: Readonly<Partial<Record<ScopeType, keyof CountRow>>> = {
  room: 'rooms',
  rack: 'racks',
  item: 'items',
};

export async function countsFor(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<CascadeCounts> {
  const row =
    (await selectOne<CountRow>(
      db
        .prepare(
          `${subtreeCte(type)}
           SELECT
             (SELECT count(*) FROM room_set) AS rooms,
             (SELECT count(*) FROM rack_set) AS racks,
             (SELECT count(*) FROM item_set) AS items,
             (SELECT count(*) FROM cable_drops WHERE room_id IN (SELECT id FROM room_set)) AS drops,
             (SELECT count(*) FROM photos WHERE ${subtreeNodes(type)} AND archived_at IS NULL) AS photos,
             (SELECT count(*) FROM checklists WHERE property_id IN (SELECT id FROM property_set)) AS checklists`,
        )
        .bind(id),
    )) ?? EMPTY;
  const self = SELF_COLUMN[type];
  const counts = self === undefined ? row : { ...row, [self]: Math.max(row[self] - 1, 0) };
  if (type !== 'client') {
    return { properties: 0, ...counts };
  }
  const propertyRow = await selectOne<{ n: number }>(
    db.prepare('SELECT count(*) AS n FROM properties WHERE client_id = ?1').bind(id),
  );
  return { properties: propertyRow?.n ?? 0, ...counts };
}
