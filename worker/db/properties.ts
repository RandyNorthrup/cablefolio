// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { type EstateScope, scopedPrepare } from './scope.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  Property,
  PropertyInput,
  PropertyKind,
  PropertyPatch,
} from '../../shared/schemas/property.ts';

interface PropertyRow {
  id: string;
  client_id: string;
  name: string;
  identifier: string;
  kind: PropertyKind;
  address_line1: string;
  address_line2: string;
  city: string;
  region: string;
  postal_code: string;
  latitude: number | null;
  longitude: number | null;
  placed_at: string | null;
  parking: string;
  entry: string;
  hours: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string;
}

const COLUMNS =
  'id, client_id, name, identifier, kind, address_line1, address_line2, city, region, postal_code, latitude, longitude, placed_at, parking, entry, hours, sort_order, created_at, updated_at, archived_at, archived_by';
const PATCH_COLUMNS = {
  identifier: 'identifier',
  name: 'name',
  kind: 'kind',
  addressLine1: 'address_line1',
  addressLine2: 'address_line2',
  city: 'city',
  region: 'region',
  postalCode: 'postal_code',
  parking: 'parking',
  entry: 'entry',
  hours: 'hours',
} as const;

function toProperty(row: PropertyRow): Property {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    identifier: row.identifier,
    kind: row.kind,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    region: row.region,
    postalCode: row.postal_code,
    latitude: row.latitude,
    longitude: row.longitude,
    placedAt: row.placed_at,
    parking: row.parking,
    entry: row.entry,
    hours: row.hours,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    archivedBy: row.archived_by,
  };
}

export async function listPropertiesByClient(
  db: D1Database,
  clientId: string,
): Promise<Property[]> {
  const rows = await selectAll<PropertyRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM properties WHERE client_id = ?1 ORDER BY sort_order, name COLLATE NOCASE`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toProperty(row));
}

/**
 * Every property of every client with the client's name, for the property map —
 * or, for an account limited to one client (`clientId`), that client's
 * properties alone, narrowed by worker/db/scope.ts as the dashboard and the
 * other estate reads are.
 */
export async function listAllProperties(
  db: D1Database,
  scope: EstateScope,
): Promise<(Property & { readonly clientName: string })[]> {
  const rows = await selectAll<PropertyRow & { client_name: string }>(
    scopedPrepare(
      db,
      scope,
    )(
      `SELECT p.*, c.name AS client_name
       FROM properties p JOIN clients c ON c.id = p.client_id
       ORDER BY c.name COLLATE NOCASE, p.sort_order, p.name COLLATE NOCASE`,
    ),
  );
  return rows.map((row) => ({ ...toProperty(row), clientName: row.client_name }));
}

export async function getProperty(db: D1Database, id: string): Promise<Property | null> {
  const row = await selectOne<PropertyRow>(
    db.prepare(`SELECT ${COLUMNS} FROM properties WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toProperty(row);
}

/** A point on the map, or nothing known, and when the address was looked up (null: it was not). */
export interface Place {
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly placedAt: string | null;
}

export const NOWHERE: Place = { latitude: null, longitude: null, placedAt: null };

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createProperty(
  db: D1Database,
  clientId: string,
  input: PropertyInput,
  place: Place,
  id: string = newId(),
): Promise<Property> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'properties', 'client_id', clientId);
  await db
    .prepare(
      `INSERT INTO properties (id, client_id, name, kind, address_line1, address_line2, city, region, postal_code, latitude, longitude, placed_at, parking, entry, hours, sort_order, created_at, updated_at, identifier)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?18)`,
    )
    .bind(
      id,
      clientId,
      input.name,
      input.kind,
      input.addressLine1,
      input.addressLine2,
      input.city,
      input.region,
      input.postalCode,
      place.latitude,
      place.longitude,
      place.placedAt,
      input.parking,
      input.entry,
      input.hours,
      sortOrder,
      now,
      input.identifier ?? '',
    )
    .run();
  return {
    id,
    clientId,
    ...input,
    ...place,
    sortOrder,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    archivedBy: '',
    identifier: await savedIdentifier(db, 'properties', id),
  };
}

/** Record (or clear) where the address geocodes to and when it was looked up. */
export async function setPlace(db: D1Database, id: string, place: Place): Promise<void> {
  await db
    .prepare('UPDATE properties SET latitude = ?1, longitude = ?2, placed_at = ?3 WHERE id = ?4')
    .bind(place.latitude, place.longitude, place.placedAt, id)
    .run();
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateProperty(
  db: D1Database,
  id: string,
  patch: PropertyPatch,
  ifMatch: string | null = null,
): Promise<Property | null> {
  return (await updateRow(db, 'properties', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getProperty(db, id)
    : null;
}

/**
 * Archive a property (`at` a timestamp) or bring it back (`at` null), naming
 * who did it. `updated_at` stays, as for a client.
 */
export async function setPropertyArchived(
  db: D1Database,
  id: string,
  at: string | null,
  by: string,
): Promise<Property | null> {
  await db
    .prepare('UPDATE properties SET archived_at = ?2, archived_by = ?3 WHERE id = ?1')
    .bind(id, at, at === null ? '' : by)
    .run();
  return await getProperty(db, id);
}

/**
 * How many properties the organization holds (the Free plan's cap): archived
 * ones too, since they are kept and still read; one in the recycle bin is not
 * counted until it is restored.
 */
export async function countOrganizationProperties(
  db: D1Database,
  organizationId: string,
): Promise<number> {
  const row = await selectOne<{ n: number }>(
    db
      .prepare(
        'SELECT count(*) AS n FROM properties p JOIN clients c ON c.id = p.client_id WHERE c.organization_id = ?1',
      )
      .bind(organizationId),
  );
  return row?.n ?? 0;
}

/** A client's property of this name, whatever its case, or null; an import matches a site by it. */
export async function propertyIdNamed(
  db: D1Database,
  clientId: string,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM properties WHERE client_id = ?1 AND lower(trim(name)) = lower(trim(?2))
         ORDER BY created_at, id LIMIT 1`,
      )
      .bind(clientId, name),
  );
  return row?.id ?? null;
}
