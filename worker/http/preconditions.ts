// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS, IF_MATCH_HEADER } from '../../shared/constants.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { AppError } from './errors.ts';
import type { Context } from 'hono';

// Optimistic concurrency for the map, so a write made on a phone with no
// signal can be replayed later without quietly overwriting what somebody
// changed in the meantime.
//
// A single node's GET answers an `ETag` carrying the row's `updatedAt`. A
// write may send that value back as `If-Match`; when it no longer matches
// the row, nothing is written and the reply is 412 `stale` carrying the row
// as it now stands, which is what the conflict resolver shows beside the
// edit that was queued. A write with no `If-Match` behaves exactly as it did
// before this existed, so nothing outside the offline queue changes.
//
// Where the write is a single UPDATE the check travels into its WHERE clause
// (worker/db/sql.ts `buildUpdate`), so the comparison and the write are one
// statement and no other request can land between them. Where it is not — a
// duplicate, which only reads its source — `assertFresh` compares the row the
// route already loaded.

/** The value a quoted ETag carries, e.g. `"2026-09-07T…"` → `2026-09-07T…`. */
const QUOTED = /^"(?<value>.*)"$/u;

/** A node's version as an ETag: its `updatedAt`, quoted as the header requires. */
export function etagFor(updatedAt: string): string {
  return `"${updatedAt}"`;
}

/**
 * The version the client last saw, from `If-Match`, or null when the header
 * is absent. The value is accepted quoted (as an ETag is written) or bare,
 * because a hand-rolled client script is likelier to send the bare stamp
 * than to remember the quotes. `*` is the header's "any version" wildcard
 * and means the same thing as sending nothing.
 */
export function ifMatch(c: Context): string | null {
  const header = c.req.header(IF_MATCH_HEADER);
  if (header === undefined || header === '*') {
    return null;
  }
  return QUOTED.exec(header)?.groups?.['value'] ?? header;
}

/** Put the row's version on a single-node read, so the next write can quote it. */
export function setEtag(c: Context, updatedAt: string): void {
  c.header('ETag', etagFor(updatedAt));
}

/**
 * The 412 a stale write earns: nothing was written, and `current` is the row
 * as it now stands so the client can show both sides of the conflict.
 */
export function stale(current: unknown): AppError {
  return new AppError(
    HTTP_STATUS.PRECONDITION_FAILED,
    API_ERROR.STALE,
    'This was changed elsewhere since you last read it',
    {},
    { current },
  );
}

/**
 * Throws the 412 unless the row is still the version the client last saw.
 * For the writes that cannot fold the check into their statement: a
 * duplicate reads its source and creates something else, and a delete is a
 * batch of many statements, so neither has one UPDATE to guard.
 */
export function assertFresh(
  expected: string | null,
  current: { readonly updatedAt: string },
): void {
  if (expected !== null && expected !== current.updatedAt) {
    throw stale(current);
  }
}

/**
 * The freshness check a delete makes before its cascade runs. The row is
 * read and compared here rather than guarded in a statement, because
 * removing a node is a batch of many; the window between the two is one
 * request's own. A row that is already gone is left to the route's own 404.
 */
export async function assertFreshBefore(
  c: Context,
  load: () => Promise<{ readonly updatedAt: string } | null>,
): Promise<void> {
  const expected = ifMatch(c);
  if (expected === null) {
    return;
  }
  const current = await load();
  if (current !== null) {
    assertFresh(expected, current);
  }
}

/**
 * The row a guarded write produced, or the 412 with the row as it now
 * stands. `written` is null when the UPDATE's `If-Match` guard matched
 * nothing; the route has already found the row, so the only way to miss it
 * is a version that has moved on (or a delete that landed in between, which
 * the null `current` says plainly).
 */
export async function orStale<T>(written: T | null, fresh: () => Promise<T | null>): Promise<T> {
  if (written !== null) {
    return written;
  }
  throw stale(await fresh());
}

/**
 * The id a create was told to use, or null. A queued create carries the id
 * the client already put in its own copy, so replaying it finds that row
 * instead of making a second one. It must be the same shape the Worker
 * generates (`worker/db/ids.ts` is `crypto.randomUUID`), which is exactly
 * what `idSchema` accepts; anything else is a 400 before the row is touched.
 */
export function clientIdFrom(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || !Object.hasOwn(raw, 'id')) {
    return null;
  }
  const { id } = raw as { id: unknown };
  if (id === undefined || id === null) {
    return null;
  }
  return z.parse(idSchema, id);
}

/**
 * A create replayed: `existing` is the row already sitting at the id the
 * client asked for. The same request answers 200 with that row; a different
 * one is a 409, because the id names something else and making a second row
 * under it is impossible.
 *
 * "The same request" is compared field by field over what the input actually
 * carries: every key of the input must equal the stored row's value for it.
 * The row's own stamps (id, sort order, timestamps) and the fields the
 * server fills in (a generated item name) are not in the input, so they are
 * not compared.
 */
export function assertSameCreate(
  input: Readonly<Record<string, unknown>>,
  existing: Readonly<Record<string, unknown>>,
  comparison: 'input' | 'scope' = 'input',
): void {
  for (const [key, value] of Object.entries(input)) {
    // A field left blank was for the server to fill in — an item's name is
    // generated from its type when none is typed — so it says nothing about
    // whether this is the same request.
    if (comparison === 'input' && (key === 'id' || value === '')) {
      continue;
    }
    if (!Object.hasOwn(existing, key) || !same(value, existing[key])) {
      throw new AppError(
        HTTP_STATUS.CONFLICT,
        API_ERROR.ID_TAKEN,
        'That id already belongs to something else',
      );
    }
  }
}

/**
 * The id a multipart upload was told to use, from `field`, or null when the
 * form carried none. Bytes cannot be compared the way a JSON body can, so a
 * replayed upload is recognized by its id alone and checked against the node
 * it hangs off (`assertSameUpload`).
 */
export function uploadId(form: FormData, field: string): string | null {
  const value = form.get(field);
  if (value === null || typeof value !== 'string' || value === '') {
    return null;
  }
  return z.parse(idSchema, value);
}

/**
 * A replayed upload must be the same file on the same node. An id already
 * filed against a different node is a 409: it names something else, and
 * answering with that other node's photo would be a lie.
 */
export function assertSameUpload(
  stored: { readonly nodeType: string; readonly nodeId: string },
  node: { readonly type: string; readonly id: string },
): void {
  if (stored.nodeType !== node.type || stored.nodeId !== node.id) {
    throw new AppError(
      HTTP_STATUS.CONFLICT,
      API_ERROR.ID_TAKEN,
      'That id already belongs to something else',
    );
  }
}

/**
 * The row already sitting at the id a create asked for, when there is one:
 * the route answers 200 with it instead of making a second row. Null means
 * go ahead and create — either no id was given, or nothing holds it yet. A
 * row that holds the id but is something else throws the 409.
 */
export async function replayedCreate<T extends object>(
  id: string | null,
  input: Readonly<Record<string, unknown>>,
  find: (id: string) => Promise<T | null>,
  expectedScope: Readonly<Record<string, unknown>>,
  scopeOf?: (existing: T) => Promise<Readonly<Record<string, unknown>>>,
): Promise<T | null> {
  if (id === null) {
    return null;
  }
  const existing = await find(id);
  if (existing === null) {
    return null;
  }
  const stored = existing as unknown as Readonly<Record<string, unknown>>;
  // Scope is never inferred from optional input: blank/null owner or container
  // values are identity fields here, not requests for generated defaults.
  assertSameCreate(
    expectedScope,
    scopeOf === undefined ? stored : await scopeOf(existing),
    'scope',
  );
  assertSameCreate(input, stored);
  return existing;
}

/** Structural equality over the JSON shapes an input carries. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => same(entry, b[index]))
    );
  }
  if (typeof a !== 'object') {
    return false;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]))
  );
}
