// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  ArchivedMark,
  Client,
  ClientInput,
  ClientPatch,
} from '../../shared/schemas/client.ts';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

interface ClientRow {
  id: string;
  name: string;
  identifier: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string;
  sample: number;
}

const COLUMNS = 'id, name, identifier, created_at, updated_at, archived_at, archived_by, sample';
const PATCH_COLUMNS = { identifier: 'identifier', name: 'name' } as const;

function toClient(row: ClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    identifier: row.identifier,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    archivedBy: row.archived_by,
    sample: row.sample === 1,
  };
}

interface SummaryRow extends ClientRow {
  property_count: number;
  residential_count: number;
  room_count: number;
  item_count: number;
  drop_count: number;
}

/** Every client of the organization with what it holds, for the client list. */
export async function listClientsWithSummary(
  db: D1Database,
  organizationId: string,
): Promise<ClientListEntry[]> {
  const rows = await selectAll<SummaryRow>(
    db
      .prepare(
        `SELECT ${COLUMNS},
         (SELECT count(*) FROM properties p WHERE p.client_id = clients.id) AS property_count,
         (SELECT count(*) FROM properties p WHERE p.client_id = clients.id AND p.kind = 'residential') AS residential_count,
         (SELECT count(*) FROM rooms r JOIN properties p ON p.id = r.property_id
            WHERE p.client_id = clients.id) AS room_count,
         (SELECT count(*) FROM items i JOIN properties p ON p.id = i.property_id
            WHERE p.client_id = clients.id) AS item_count,
         (SELECT count(*) FROM cable_drops d JOIN rooms r ON r.id = d.room_id
            JOIN properties p ON p.id = r.property_id WHERE p.client_id = clients.id) AS drop_count
       FROM clients WHERE organization_id = ?1 ORDER BY name COLLATE NOCASE, created_at`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => ({
    ...toClient(row),
    summary: {
      properties: row.property_count,
      residential: row.residential_count,
      rooms: row.room_count,
      items: row.item_count,
      drops: row.drop_count,
    },
  }));
}

export async function getClient(db: D1Database, id: string): Promise<Client | null> {
  const row = await selectOne<ClientRow>(
    db.prepare(`SELECT ${COLUMNS} FROM clients WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toClient(row);
}

/**
 * The organization a client belongs to (0107), or null when there is no such
 * client: the one indexed read the tenant guard spends on a request that names
 * a record (worker/http/client-scope.ts), and the check behind every client id
 * a body carries.
 */
export async function organizationOfClient(db: D1Database, id: string): Promise<string | null> {
  const row = await selectOne<{ organization_id: string }>(
    db.prepare('SELECT organization_id FROM clients WHERE id = ?1').bind(id),
  );
  return row?.organization_id ?? null;
}

/** The organization a device belongs to, through its property's client; null when there is no such device. */
export async function organizationOfItem(db: D1Database, itemId: string): Promise<string | null> {
  const row = await selectOne<{ organization_id: string }>(
    db
      .prepare(
        `SELECT c.organization_id FROM items i JOIN properties p ON p.id = i.property_id
         JOIN clients c ON c.id = p.client_id WHERE i.id = ?1`,
      )
      .bind(itemId),
  );
  return row?.organization_id ?? null;
}

/** The organization a property belongs to, through its client; null when there is no such property. */
export async function organizationOfProperty(
  db: D1Database,
  propertyId: string,
): Promise<string | null> {
  const row = await selectOne<{ organization_id: string }>(
    db
      .prepare(
        'SELECT c.organization_id FROM properties p JOIN clients c ON c.id = p.client_id WHERE p.id = ?1',
      )
      .bind(propertyId),
  );
  return row?.organization_id ?? null;
}

/**
 * The organization a client belonged to whose deletion waits in the recycle bin
 * (0107 keeps the organization on the entry), or null. What places a photo or a
 * file that outlived its client — kept for a manager to remove for good until
 * the entry itself is purged — for the tenant guard alone.
 */
export async function organizationOfDeletedClient(
  db: D1Database,
  id: string,
): Promise<string | null> {
  const row = await selectOne<{ organization_id: string }>(
    db
      .prepare(
        "SELECT organization_id FROM recycle_bin WHERE node_type = 'client' AND node_id = ?1 LIMIT 1",
      )
      .bind(id),
  );
  return row?.organization_id ?? null;
}

/**
 * A new client of `organizationId`. `id` is the row's id. A create replayed
 * from the offline queue passes the id the client already generated, so the
 * replay finds its own row instead of making a second one; everything else
 * lets the Worker mint one.
 */
export async function createClient(
  db: D1Database,
  organizationId: string,
  input: ClientInput,
  id: string = newId(),
  sample = false,
): Promise<Client> {
  const now = nowIso();
  await db
    .prepare(
      'INSERT INTO clients (id, organization_id, name, created_at, updated_at, identifier, sample) VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)',
    )
    .bind(id, organizationId, input.name, now, input.identifier ?? '', sample ? 1 : 0)
    .run();
  return {
    id,
    name: input.name,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    archivedBy: '',
    sample,
    identifier: await savedIdentifier(db, 'clients', id),
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateClient(
  db: D1Database,
  id: string,
  patch: ClientPatch,
  ifMatch: string | null = null,
): Promise<Client | null> {
  return (await updateRow(db, 'clients', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getClient(db, id)
    : null;
}

/**
 * Archive a client (`at` a timestamp) or bring it back (`at` null), naming who
 * did it. `updated_at` stays: archiving is not an edit of the client's fields,
 * and a colleague's open edit form must not go stale.
 */
export async function setClientArchived(
  db: D1Database,
  id: string,
  at: string | null,
  by: string,
): Promise<Client | null> {
  await db
    .prepare('UPDATE clients SET archived_at = ?2, archived_by = ?3 WHERE id = ?1')
    .bind(id, at, at === null ? '' : by)
    .run();
  return await getClient(db, id);
}

/**
 * The ids of every archived client and property, for the reads that judge a row
 * by its path: search marks a hit under one, and the Resources tabs read
 * through a repository leave one out.
 */
export async function archivedIds(db: D1Database): Promise<ReadonlySet<string>> {
  const rows = await selectAll<{ id: string }>(
    db.prepare(
      `SELECT id FROM clients WHERE archived_at IS NOT NULL
       UNION ALL SELECT id FROM properties WHERE archived_at IS NOT NULL`,
    ),
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * The archived client or property a place sits under, the client first when
 * both are; null when neither is. The archive guard words its refusal from
 * this, and each page's banner is drawn from it.
 */
export async function archivedAbove(
  db: D1Database,
  place: { readonly clientId: string; readonly propertyId: string | null },
): Promise<ArchivedMark | null> {
  return await selectOne<ArchivedMark>(
    db
      .prepare(
        `SELECT type, id, name, archivedAt, archivedBy FROM (
           SELECT 'client' AS type, id, name, archived_at AS archivedAt, archived_by AS archivedBy
             FROM clients WHERE id = ?1 AND archived_at IS NOT NULL
           UNION ALL
           SELECT 'property' AS type, id, name, archived_at AS archivedAt, archived_by AS archivedBy
             FROM properties WHERE id = ?2 AND archived_at IS NOT NULL
         ) ORDER BY type = 'property' LIMIT 1`,
      )
      .bind(place.clientId, place.propertyId),
  );
}

/**
 * The organization's sample client (one per organization since 0127), or null
 * when it has none; another organization's is never found.
 */
export async function getSampleClient(
  db: D1Database,
  organizationId: string,
): Promise<Client | null> {
  const row = await selectOne<ClientRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM clients WHERE sample = 1 AND organization_id = ?1`)
      .bind(organizationId),
  );
  return row === null ? null : toClient(row);
}

/**
 * The client of this name, whatever its case and outer spaces, or null; the
 * first made when two share a name. An import finds the client an organization
 * already is this way rather than making a second.
 */
export async function clientIdNamed(
  db: D1Database,
  organizationId: string,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        'SELECT id FROM clients WHERE organization_id = ?2 AND lower(trim(name)) = lower(trim(?1)) ORDER BY created_at, id LIMIT 1',
      )
      .bind(name, organizationId),
  );
  return row?.id ?? null;
}
