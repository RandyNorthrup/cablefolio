// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { CROSS_NODE_LIST_LIMIT } from '../../shared/constants.ts';
import { nodeHref, sectionHref } from '../../shared/navigation.ts';
import { articleHref } from '../../shared/schemas/article.ts';
import { nodeTypeSchema, type PathEntry } from '../../shared/schemas/common.ts';
import {
  RELATIONSHIP_NODE_TYPES,
  type RelationshipEndpoint,
  type RelationshipNodeType,
} from '../../shared/schemas/relationship.ts';
import { pathFor } from './paths.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';

/** A safe reference with its owning node. No credential value is selected here. */
export interface ResolvedEndpoint extends RelationshipEndpoint {
  readonly owner: PathEntry;
  readonly clientId: string;
}

interface MetadataRow {
  node_type: string;
  node_id: string;
  name: string;
}

/** Where a kind of endpoint is kept, and how SQL reads it. */
interface EndpointSource {
  readonly table: string;
  readonly id: string;
  /** What a person searches for it by, and what it is called unless `shown` says otherwise. */
  readonly name: string;
  readonly shown?: string;
  readonly where?: string;
  /** The node a record that is not a node itself hangs on: its type and its id. */
  readonly ownerType?: string;
  readonly owner?: string;
}

/** An article or a record: filed under a property, or under the client when it names none. */
const FILED = {
  ownerType: "CASE WHEN property_id IS NULL THEN 'client' ELSE 'property' END",
  owner: 'coalesce(property_id, client_id)',
} as const;

/**
 * Where each kind of record is kept, what it is called, and, for one that is
 * not a node, where it hangs. A draft article is no endpoint, the way an
 * archived file is not: a relationship is read by everyone who can see either
 * end, and a draft is read by its author and the managers alone, so it is
 * linked once published.
 */
const ENDPOINT_SOURCES: Readonly<Record<RelationshipNodeType, EndpointSource>> = {
  client: { table: 'clients', id: 'id', name: 'name' },
  property: { table: 'properties', id: 'id', name: 'name' },
  room: { table: 'rooms', id: 'id', name: 'name' },
  rack: { table: 'racks', id: 'id', name: 'name' },
  item: { table: 'items', id: 'id', name: 'name' },
  drop: { table: 'cable_drops', id: 'id', name: 'label' },
  article: { table: 'articles', id: 'id', name: 'title', where: 'draft = 0', ...FILED },
  record: { table: 'records', id: 'id', name: 'name', ...FILED },
  attachment: {
    table: 'attachments',
    id: 'id',
    name: "coalesce(nullif(title, ''), filename)",
    where: 'archived_at IS NULL',
    ownerType: 'node_type',
    owner: 'node_id',
  },
  credential: {
    table: 'item_credentials JOIN items ON items.id = item_id',
    id: 'item_id',
    name: 'name',
    shown: "'Device credentials'",
    ownerType: "'item'",
    owner: 'item_id',
  },
  vault: {
    table: 'client_credentials',
    id: 'id',
    name: 'label',
    ownerType: "'client'",
    owner: 'client_id',
  },
  access: {
    table: 'property_access JOIN properties ON properties.id = property_id',
    id: 'property_id',
    name: 'name',
    shown: "'Access codes'",
    ownerType: "'property'",
    owner: 'property_id',
  },
};

/** The tables that hold endpoints: the kind their rows are, and the column that names one. */
export const ENDPOINT_TABLES: ReadonlyMap<
  string,
  { readonly type: RelationshipNodeType; readonly id: string }
> = new Map(
  RELATIONSHIP_NODE_TYPES.map((type) => {
    const { table, id } = ENDPOINT_SOURCES[type];
    // Some are read through a join, for the name; the first table is their own.
    return [table.split(' ', 1)[0] ?? table, { type, id }];
  }),
);

/** Where an endpoint opens: its own page, or the part of its owner's page that lists it. */
function endpointHref(type: RelationshipNodeType, id: string, owner: PathEntry): string {
  switch (type) {
    case 'article': {
      return articleHref(id);
    }
    case 'record':
    case 'attachment': {
      return sectionHref(owner.type, owner.id, 'files');
    }
    case 'vault': {
      return sectionHref('client', owner.id, 'credentials');
    }
    case 'client':
    case 'property':
    case 'room':
    case 'rack':
    case 'item':
    case 'drop':
    case 'credential':
    case 'access': {
      return nodeHref(owner.type, owner.id);
    }
  }
}

/** Resolve only public labels and ownership; a missing or archived endpoint has no reference. */
export async function resolveEndpoint(
  db: D1Database,
  type: RelationshipNodeType,
  id: string,
): Promise<ResolvedEndpoint | null> {
  const node = z.safeParse(nodeTypeSchema, type);
  let path: PathEntry[] | null;
  let name: string;
  if (node.success) {
    path = await pathFor(db, node.data, id);
    name = path?.at(-1)?.name ?? '';
  } else {
    const source = ENDPOINT_SOURCES[type];
    if (source.ownerType === undefined || source.owner === undefined) {
      throw new Error(`No owner is known for ${type}`);
    }
    const row = await selectOne<MetadataRow>(
      db
        .prepare(
          `SELECT ${source.ownerType} AS node_type, ${source.owner} AS node_id, ${source.shown ?? source.name} AS name
           FROM ${source.table} WHERE ${source.id} = ?1 AND ${source.where ?? '1'}`,
        )
        .bind(id),
    );
    if (row === null) return null;
    path = await pathFor(db, z.parse(nodeTypeSchema, row.node_type), row.node_id);
    name = row.name;
  }
  const owner = path?.at(-1);
  const clientId = path?.[0]?.id;
  if (path === null || owner === undefined || clientId === undefined) return null;
  const href = endpointHref(type, id, owner);
  return { type, id, name, href, path: node.success ? path.slice(0, -1) : path, owner, clientId };
}

/** What a relationship is read within: a whole client, or one of its properties. */
export type RelationshipScope = Extract<ScopeType, 'client' | 'property'>;

/**
 * Which rows of each source lie in the scope whose id is bound as ?1. It uses
 * the same subtree sets as reports and deletion, including unplaced
 * inventory. The client itself and its vault are in no property.
 */
function endpointScope(type: RelationshipNodeType, scope: RelationshipScope): string {
  const wide = scope === 'client';
  const filed = wide ? 'client_id = ?1' : 'property_id = ?1';
  const conditions: Readonly<Record<RelationshipNodeType, string>> = {
    client: wide ? 'id = ?1' : '0',
    property: 'id IN (SELECT id FROM property_set)',
    room: 'id IN (SELECT id FROM room_set)',
    rack: 'id IN (SELECT id FROM rack_set)',
    item: 'id IN (SELECT id FROM item_set)',
    drop: 'room_id IN (SELECT id FROM room_set)',
    article: filed,
    record: filed,
    vault: wide ? 'client_id = ?1' : '0',
    attachment: subtreeNodes(scope),
    credential: 'item_id IN (SELECT id FROM item_set)',
    access: 'property_id IN (SELECT id FROM property_set)',
  };
  return `(${conditions[type]}) AND ${ENDPOINT_SOURCES[type].where ?? '1'}`;
}

/**
 * One end of a `relationships` row, as SQL over `subtreeCte(scope)`: whether
 * it lies in the scope, what it is called, and the node it hangs on.
 */
export function endpointSql(
  end: 'from' | 'to',
  scope: RelationshipScope,
): { readonly inScope: string; readonly name: string; readonly owner: string } {
  const id = `${end}_node_id`;
  const type = `${end}_node_type`;
  const read = (column: (source: EndpointSource) => string): string => {
    const cases = RELATIONSHIP_NODE_TYPES.map((kind) => {
      const source = ENDPOINT_SOURCES[kind];
      return `WHEN '${kind}' THEN (SELECT ${column(source)} FROM ${source.table} WHERE ${source.id} = ${id})`;
    });
    return `CASE ${type} ${cases.join(' ')} END`;
  };
  const within = RELATIONSHIP_NODE_TYPES.map((kind) => {
    const source = ENDPOINT_SOURCES[kind];
    return `(${type} = '${kind}' AND ${id} IN (SELECT ${source.id} FROM ${source.table} WHERE ${endpointScope(kind, scope)}))`;
  });
  return {
    inScope: `(${within.join(' OR ')})`,
    name: read((source) => source.shown ?? source.name),
    owner: read((source) => source.owner ?? source.id),
  };
}

/** Search candidates within the source client; paths are checked before counting or returning. */
export async function endpointCandidates(
  db: D1Database,
  clientId: string,
  query: string,
): Promise<{ endpoints: RelationshipEndpoint[]; truncated: boolean }> {
  const endpoints: RelationshipEndpoint[] = [];
  for (const type of RELATIONSHIP_NODE_TYPES) {
    const source = ENDPOINT_SOURCES[type];
    const rows = await selectAll<{ id: string }>(
      db
        .prepare(
          `${subtreeCte('client')} SELECT ${source.id} AS id FROM ${source.table} WHERE ${endpointScope(type, 'client')} AND instr(lower(${source.name}), ?2) > 0 ORDER BY ${source.name}, ${source.id} LIMIT ?3`,
        )
        .bind(clientId, query.toLowerCase(), CROSS_NODE_LIST_LIMIT + 1 - endpoints.length),
    );
    for (const row of rows) {
      const endpoint = await resolveEndpoint(db, type, row.id);
      if (endpoint?.clientId !== clientId) continue;
      if (endpoints.length === CROSS_NODE_LIST_LIMIT) return { endpoints, truncated: true };
      endpoints.push(endpoint);
    }
  }
  return { endpoints, truncated: false };
}
