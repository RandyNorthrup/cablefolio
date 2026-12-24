// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { archivedAbove } from '../db/clients.ts';
import { selectOne } from '../db/sql.ts';
import { canReach, placeOfContext } from './client-scope.ts';
import { archived, conflict } from './errors.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { AppEnv } from '../app-env.ts';
import type { RecordPlace } from '../db/ownership.ts';
import type { Context, MiddlewareHandler } from 'hono';

// An archived client or property is read-only.
//
// Every write — POST, PUT, PATCH, DELETE — to a path under an archived
// client or property is refused with a 409 `archived` whose message names
// the record and says to unarchive it. The request is placed exactly as the
// client scope places it (client-scope.ts `placeOfRequest`): a tree node
// through its path, a record addressed by its own id through
// worker/db/ownership.ts. A path that names no record (creating a client,
// the account-wide routes) is under nothing and passes; so does one the
// placing cannot resolve, which the route itself answers with its own 404.
//
// A few writes stay open under an archive: archiving and unarchiving themselves
// (the archive routes check the client above a property on their own), and
// revoking a share link or a one-time link, canceling a credential request, and
// rejecting a login a client sent, because each closes access or destroys a
// secret, never changes the record.
//
// This runs before the idempotency middleware, as the client scope does, so
// a refusal is never stored as the reply to its key: once the record is
// unarchived, the same queued write retried with the same key goes through.

const OPEN_UNDER_ARCHIVE: readonly { readonly method: string; readonly path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/(?:clients|properties)\/[^/]+\/(?:archive|unarchive)$/u },
  { method: 'DELETE', path: /^\/api\/shares\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/guest-passes\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/secret-links\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/credential-requests\/[^/]+$/u },
  { method: 'POST', path: /^\/api\/credential-requests\/[^/]+\/reject$/u },
];

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** What an archived record is called in a refusal. */
interface ArchivedName {
  readonly type: 'client' | 'property';
  readonly name: string;
}

/** The refusal's words: what is archived, that it is read-only, and the way back. */
function archivedMessage(row: ArchivedName): string {
  return `The ${row.type} “${row.name}” is archived and read-only. Unarchive the ${row.type} to change anything in it.`;
}

export const enforceArchive: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  if (READS.has(method)) {
    await next();
    return;
  }
  const pathname = c.req.path;
  if (OPEN_UNDER_ARCHIVE.some((route) => route.method === method && route.path.test(pathname))) {
    await next();
    return;
  }
  const placed = await placeOfContext(c);
  if (placed.kind === 'placed' && placed.place !== null) {
    await assertWritableAt(c.env.DB, placed.place);
  }
  await next();
};

/**
 * Refuse a write under an archived client or property: the guard's own check,
 * and the one a route makes when its body rather than its path reaches into
 * one (a room or a property moved into it).
 */
export async function assertWritableAt(
  db: D1Database,
  place: Pick<RecordPlace, 'clientId' | 'propertyId'>,
): Promise<void> {
  const row = await archivedAbove(db, place);
  if (row !== null) {
    throw archived(archivedMessage(row));
  }
}

/**
 * Refuse a write to a node that is no longer where the request found it: a
 * change or an import row names the client it was made under, and its node may
 * have moved since, to a client the account cannot reach or to a place that is
 * archived. The path says where the node is now.
 */
export async function assertWritableNow(
  c: Context<AppEnv>,
  path: readonly PathEntry[],
): Promise<void> {
  const client = path[0]?.id;
  if (client === undefined || !(await canReach(c, client))) {
    throw conflict('It has been moved to another client since');
  }
  const propertyId = path.find((node) => node.type === 'property')?.id ?? null;
  await assertWritableAt(c.env.DB, { clientId: client, propertyId });
}

/**
 * Refuse a write that names devices in its body when any of them sits in an
 * archived property: a link or a power feed reaching into one. The client in
 * the path is the guard's to check; these are the ends the path does not name.
 * Only the organization's devices are looked at: another organization's
 * property is never named in a refusal (the route then refuses the device
 * itself as not under the client).
 */
export async function assertDevicesWritable(
  db: D1Database,
  organizationId: string,
  itemIds: readonly string[],
): Promise<void> {
  const row = await selectOne<ArchivedName>(
    db
      .prepare(
        `SELECT 'property' AS type, p.name FROM items i JOIN properties p ON p.id = i.property_id
         JOIN clients c ON c.id = p.client_id
         WHERE i.id IN (SELECT value FROM json_each(?1)) AND c.organization_id = ?2
           AND p.archived_at IS NOT NULL LIMIT 1`,
      )
      .bind(JSON.stringify(itemIds), organizationId),
  );
  if (row !== null) {
    throw archived(archivedMessage(row));
  }
}
