// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  relationshipKindSchema,
  relationshipNodeTypeSchema,
  relationshipPhrase,
  type RelationshipInput,
  type RelationshipNodeType,
  type RelationshipView,
} from '../../shared/schemas/relationship.ts';
import { newId } from './ids.ts';
import { endpointSql, resolveEndpoint } from './relationship-endpoints.ts';
import { subtreeCte } from './scope.ts';
import { selectAll } from './sql.ts';
import { nowIso } from './time.ts';

interface RelationshipRow {
  id: string;
  kind: string;
  from_node_type: string;
  from_node_id: string;
  to_node_type: string;
  to_node_id: string;
  note: string;
  created_at: string;
}

/** Both ends are resolved and kept within the owner's client before any metadata is returned. */
export async function listRelationships(
  db: D1Database,
  type: RelationshipNodeType,
  id: string,
  clientId: string | null,
): Promise<RelationshipView[]> {
  const rows = await selectAll<RelationshipRow>(
    db
      .prepare(
        `SELECT id, kind, from_node_type, from_node_id, to_node_type, to_node_id, note, created_at FROM relationships
    WHERE (from_node_type = ?1 AND from_node_id = ?2) OR (to_node_type = ?1 AND to_node_id = ?2) ORDER BY created_at, id`,
      )
      .bind(type, id),
  );
  const views: RelationshipView[] = [];
  for (const row of rows) {
    const outgoing = row.from_node_type === type && row.from_node_id === id;
    const other = await resolveEndpoint(
      db,
      z.parse(relationshipNodeTypeSchema, outgoing ? row.to_node_type : row.from_node_type),
      outgoing ? row.to_node_id : row.from_node_id,
    );
    if (other === null || (clientId !== null && other.clientId !== clientId)) continue;
    views.push({
      id: row.id,
      kind: z.parse(relationshipKindSchema, row.kind),
      direction: outgoing ? 'out' : 'in',
      other,
      note: row.note,
      createdAt: row.created_at,
    });
  }
  return views;
}

export async function addRelationship(
  db: D1Database,
  type: RelationshipNodeType,
  id: string,
  input: RelationshipInput,
): Promise<string | null> {
  const relationshipId = newId();
  const now = nowIso();
  const result = await db
    .prepare(
      `INSERT INTO relationships (id, kind, from_node_type, from_node_id, to_node_type, to_node_id, note, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
    ON CONFLICT (from_node_type, from_node_id, to_node_type, to_node_id, kind) DO NOTHING`,
    )
    .bind(relationshipId, input.kind, type, id, input.toType, input.toId, input.note, now)
    .run();
  return result.meta.changes === 0 ? null : relationshipId;
}

export async function removeRelationship(
  db: D1Database,
  type: RelationshipNodeType,
  id: string,
  relationshipId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `DELETE FROM relationships WHERE id = ?1 AND ((from_node_type = ?2 AND from_node_id = ?3) OR (to_node_type = ?2 AND to_node_id = ?3))`,
    )
    .bind(relationshipId, type, id)
    .run();
  return result.meta.changes > 0;
}

/** The rows with either end among these records, each given as its type and id, whole as they stand. */
export async function relationshipsTouching(
  db: D1Database,
  ends: readonly (readonly [RelationshipNodeType, string])[],
): Promise<Record<string, unknown>[]> {
  const among =
    "(SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1))";
  return await selectAll<Record<string, unknown>>(
    db
      .prepare(
        `SELECT * FROM relationships
         WHERE (from_node_type, from_node_id) IN ${among} OR (to_node_type, to_node_id) IN ${among}
         ORDER BY created_at, id`,
      )
      .bind(JSON.stringify(ends)),
  );
}

const RELATIONSHIP_COLUMNS = [
  'id',
  'kind',
  'from_node_type',
  'from_node_id',
  'to_node_type',
  'to_node_id',
  'note',
  'created_at',
  'updated_at',
] as const;

/**
 * Put back rows as `relationshipsTouching` gave them; how many are there
 * again. One comes back only while both its ends are in the client and may be
 * linked, and nobody has linked the same two again meanwhile.
 */
export async function restoreRelationships(
  db: D1Database,
  clientId: string,
  rows: readonly Readonly<Record<string, unknown>>[],
): Promise<number> {
  const columns = RELATIONSHIP_COLUMNS.join(', ');
  const values = RELATIONSHIP_COLUMNS.map(
    (column) => `json_extract(value, '$.${column}') AS ${column}`,
  ).join(', ');
  const result = await db
    .prepare(
      `${subtreeCte('client')}
       INSERT OR IGNORE INTO relationships (${columns})
       SELECT ${columns} FROM (SELECT ${values} FROM json_each(?2))
       WHERE ${endpointSql('from', 'client').inScope} AND ${endpointSql('to', 'client').inScope}`,
    )
    .bind(clientId, JSON.stringify(rows))
    .run();
  return result.meta.changes;
}

/** A link between two records of the reported scope, each end named and placed. */
interface ReportedRow {
  kind: string;
  note: string;
  from_name: string;
  from_owner: string;
  to_name: string;
  to_owner: string;
}

/**
 * The lines each node of a report carries about its links: only those with
 * both ends in the client (or in the one property reported), found and named
 * by a single statement, however many links other clients hold.
 */
export async function relationshipReport(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
): Promise<Map<string, string[]>> {
  const scope = propertyId === null ? 'client' : 'property';
  const from = endpointSql('from', scope);
  const to = endpointSql('to', scope);
  const rows = await selectAll<ReportedRow>(
    db
      .prepare(
        `${subtreeCte(scope)}
         SELECT kind, note, ${from.name} AS from_name, ${from.owner} AS from_owner,
           ${to.name} AS to_name, ${to.owner} AS to_owner
         FROM relationships WHERE ${from.inScope} AND ${to.inScope} ORDER BY created_at, id`,
      )
      .bind(propertyId ?? clientId),
  );
  const lines = new Map<string, string[]>();
  for (const row of rows) {
    const kind = z.parse(relationshipKindSchema, row.kind);
    const ends = [
      { self: row.from_name, owner: row.from_owner, other: row.to_name, direction: 'out' },
      { self: row.to_name, owner: row.to_owner, other: row.from_name, direction: 'in' },
    ] as const;
    for (const { self, owner, other, direction } of ends) {
      const text = `${self} ${relationshipPhrase(kind, direction)} ${other}${row.note === '' ? '' : `: ${row.note}`}`;
      lines.set(owner, [...(lines.get(owner) ?? []), text]);
    }
  }
  return lines;
}
