// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type Contact,
  type ContactInput,
  type ContactNodeType,
  contactNodeTypeSchema,
  type ContactPatch,
} from '../../shared/schemas/contact.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { buildUpdate, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Contacts: one row per person, keyed by the client or property they
// belong to. The preferred contact is listed first; marking one preferred
// clears the flag on the node's others in the same batch, so a node never
// has two. Contacts have no foreign key to their node (the key is
// polymorphic, like notes), so the cascade removes them with the subtree —
// see deleteContactsUnder.

interface ContactRow {
  id: string;
  node_type: string;
  node_id: string;
  name: string;
  role: string;
  phone: string;
  email: string;
  preferred: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, node_type, node_id, name, role, phone, email, preferred, sort_order, created_at, updated_at';
const ORDER = 'ORDER BY preferred DESC, sort_order, created_at, id';
const PATCH_COLUMNS = {
  name: 'name',
  role: 'role',
  phone: 'phone',
  email: 'email',
  preferred: 'preferred',
} as const;

function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    nodeType: z.parse(contactNodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    name: row.name,
    role: row.role,
    phone: row.phone,
    email: row.email,
    preferred: row.preferred === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** SQLite keeps the flag as 0/1; a patch that names it is bound that way. */
function flagged(patch: ContactPatch): Readonly<Record<string, unknown>> {
  return patch.preferred === undefined ? patch : { ...patch, preferred: patch.preferred ? 1 : 0 };
}

/** Statement clearing the preferred flag on every contact of a node but one. */
function demoteOthers(
  db: D1Database,
  nodeType: ContactNodeType,
  nodeId: string,
  keepId: string,
): D1PreparedStatement {
  return db
    .prepare(
      'UPDATE contacts SET preferred = 0 WHERE node_type = ?1 AND node_id = ?2 AND id <> ?3 AND preferred = 1',
    )
    .bind(nodeType, nodeId, keepId);
}

/** A node's contacts, the preferred one first. */
export async function listContacts(
  db: D1Database,
  nodeType: ContactNodeType,
  nodeId: string,
): Promise<Contact[]> {
  const rows = await selectAll<ContactRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM contacts WHERE node_type = ?1 AND node_id = ?2 ${ORDER}`)
      .bind(nodeType, nodeId),
  );
  return rows.map((row) => toContact(row));
}

export async function getContact(db: D1Database, id: string): Promise<Contact | null> {
  const row = await selectOne<ContactRow>(
    db.prepare(`SELECT ${COLUMNS} FROM contacts WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toContact(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createContact(
  db: D1Database,
  nodeType: ContactNodeType,
  nodeId: string,
  input: ContactInput,
  contactId: string = newId(),
): Promise<Contact> {
  const id = contactId;
  const now = nowIso();
  const next = await selectOne<{ next: number }>(
    db
      .prepare(
        'SELECT coalesce(max(sort_order), -1) + 1 AS next FROM contacts WHERE node_type = ?1 AND node_id = ?2',
      )
      .bind(nodeType, nodeId),
  );
  const sortOrder = next?.next ?? 0;
  const insert = db
    .prepare(
      `INSERT INTO contacts (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
    )
    .bind(
      id,
      nodeType,
      nodeId,
      input.name,
      input.role,
      input.phone,
      input.email,
      input.preferred ? 1 : 0,
      sortOrder,
      now,
    );
  await (input.preferred
    ? db.batch([insert, demoteOthers(db, nodeType, nodeId, id)])
    : insert.run());
  return { id, nodeType, nodeId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateContact(
  db: D1Database,
  id: string,
  patch: ContactPatch,
  ifMatch: string | null = null,
): Promise<Contact | null> {
  const existing = await getContact(db, id);
  if (existing === null) {
    return null;
  }
  const { assignments, where, values } = buildUpdate(
    flagged(patch),
    PATCH_COLUMNS,
    nowIso(),
    id,
    ifMatch,
  );
  const update = db.prepare(`UPDATE contacts SET ${assignments} WHERE ${where}`).bind(...values);
  // A preferred contact demotes the others in the same statement batch, so
  // the two never disagree; the guard on the first statement means a stale
  // write demotes nothing either.
  const [result] = await (patch.preferred === true
    ? db.batch([update, demoteOthers(db, existing.nodeType, existing.nodeId, id)])
    : db.batch([update]));
  return (result?.meta.changes ?? 0) > 0 ? await getContact(db, id) : null;
}

/** Remove one contact; the row as it was, or null when there was none. */
export async function deleteContact(db: D1Database, id: string): Promise<Contact | null> {
  const contact = await getContact(db, id);
  if (contact === null) {
    return null;
  }
  await db.prepare('DELETE FROM contacts WHERE id = ?1').bind(id).run();
  return contact;
}

/**
 * WHERE predicate selecting the contacts of anything in the subtree the
 * scope CTE defines: the client itself when the scope is a client, and
 * every property in the property set (rooms and below have no contacts).
 */
function subtreeContacts(type: ScopeType): string {
  const self = type === 'client' ? "(node_type = 'client' AND node_id = ?1) OR" : '';
  return `(${self} (node_type = 'property' AND node_id IN (SELECT id FROM property_set)))`;
}

/** Contacts of the node and every property under it, for the report. */
export async function listContactsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<Contact[]> {
  const rows = await selectAll<ContactRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM contacts WHERE ${subtreeContacts(type)} ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => toContact(row));
}

/** Statement removing every contact under a node, for the cascade's transactional batch. */
export function deleteContactsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): D1PreparedStatement {
  return db
    .prepare(`${subtreeCte(type)} DELETE FROM contacts WHERE ${subtreeContacts(type)}`)
    .bind(id);
}

/** A node's contact of this name, whatever its case, or null; an import matches a person by it. */
export async function contactIdNamed(
  db: D1Database,
  nodeType: ContactNodeType,
  nodeId: string,
  name: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM contacts WHERE node_type = ?1 AND node_id = ?2
           AND lower(trim(name)) = lower(trim(?3)) ORDER BY created_at, id LIMIT 1`,
      )
      .bind(nodeType, nodeId, name),
  );
  return row?.id ?? null;
}
