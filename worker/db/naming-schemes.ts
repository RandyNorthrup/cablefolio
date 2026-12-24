// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DEFAULT_ID_PREFIXES,
  NAMING_TYPES,
  type NamingScheme,
  namingSchemeSchema,
  type NamingType,
} from '../../shared/naming.ts';
import { selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Each organization's naming scheme (migration 0051, one per organization since
// 0107): seeded with the organization (worker/db/organizations.ts). Requests
// may send sparse overrides; persistence stores a complete prefix map for the
// SQL allocator. Missing or malformed persistence is an explicit error.

interface SchemeRow {
  separator: string;
  pad: number;
  enforced: number;
  prefixes: string;
}

/** The organization's validated saved scheme, with every prefix the database allocator needs. */
export async function getNamingScheme(
  db: D1Database,
  organizationId: string,
): Promise<NamingScheme> {
  const row = await selectOne<SchemeRow>(
    db
      .prepare(
        'SELECT separator, pad, enforced, prefixes FROM organization_naming WHERE organization_id = ?1',
      )
      .bind(organizationId),
  );
  if (row === null) {
    throw new Error('The naming scheme is missing; apply database migrations');
  }
  const prefixes: unknown = JSON.parse(row.prefixes);
  const parsed = z.safeParse(namingSchemeSchema, {
    separator: row.separator,
    pad: row.pad,
    enforced: row.enforced !== 0,
    prefixes,
  });
  if (!parsed.success) {
    throw new Error('The stored naming scheme is invalid');
  }
  const scheme = parsed.data;
  if (NAMING_TYPES.some((type) => scheme.prefixes[type] === undefined)) {
    throw new Error('The stored naming scheme is missing a prefix');
  }
  return scheme;
}

/** Save the organization's naming scheme, creating its row or replacing it. */
export async function setNamingScheme(
  db: D1Database,
  organizationId: string,
  scheme: NamingScheme,
): Promise<NamingScheme> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO organization_naming (organization_id, separator, pad, enforced, prefixes, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
       ON CONFLICT (organization_id) DO UPDATE SET
         separator = ?2, pad = ?3, enforced = ?4, prefixes = ?5, updated_at = ?6`,
    )
    .bind(
      organizationId,
      scheme.separator,
      scheme.pad,
      scheme.enforced ? 1 : 0,
      JSON.stringify({ ...DEFAULT_ID_PREFIXES, ...scheme.prefixes }),
      now,
    )
    .run();
  return await getNamingScheme(db, organizationId);
}

/**
 * The short ID the allocator trigger would give the next node of `type` under
 * `parent` ('property:<id>', 'client:<id>', …) in `organizationId`, without
 * taking it: the same expression as the trigger in migration 0051 (0107), so a
 * move preview can offer the ID the move would otherwise assign.
 */
export async function nextIdentifier(
  db: D1Database,
  organizationId: string,
  parent: string,
  type: NamingType,
): Promise<string> {
  const row = await selectOne<{ identifier: string }>(
    db
      .prepare(
        `SELECT base || printf('%0*d', pad, 1 + coalesce((
           SELECT max(CAST(substr(identifier, length(base) + 1) AS INTEGER))
           FROM node_identifiers WHERE parent = ?1
             AND substr(upper(identifier), 1, length(base)) = base
             AND substr(identifier, length(base) + 1) <> ''
             AND substr(identifier, length(base) + 1) NOT GLOB '*[^0-9]*'
         ), 0)) AS identifier
         FROM (SELECT json_extract(prefixes, '$.' || ?2) || separator AS base, pad
           FROM organization_naming WHERE organization_id = ?3)`,
      )
      .bind(parent, type, organizationId),
  );
  if (row === null) {
    throw new Error('The naming scheme is missing; apply database migrations');
  }
  return row.identifier;
}

/** Read the ID assigned by the INSERT trigger, never inventing one in a response. */
export async function savedIdentifier(
  db: D1Database,
  table: 'clients' | 'properties' | 'rooms' | 'racks' | 'items' | 'cable_drops',
  id: string,
): Promise<string> {
  const row = await selectOne<{ identifier: string }>(
    db.prepare(`SELECT identifier FROM ${table} WHERE id = ?1`).bind(id),
  );
  if (row === null || row.identifier === '') {
    throw new Error('The saved node has no short ID');
  }
  return row.identifier;
}
