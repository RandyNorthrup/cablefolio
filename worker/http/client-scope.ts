// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { canReachClient } from '../../shared/roles.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { organizationOfClient, organizationOfDeletedClient } from '../db/clients.ts';
import {
  belongsToOrganization,
  isOrganizationRecordGroup,
  isOwnedRecordGroup,
  isTypedRecordGroup,
  owningPlaceOf,
  placeOfPath,
  type RecordPlace,
} from '../db/ownership.ts';
import { pathFor } from '../db/paths.ts';
import { forbidden, notFound } from './errors.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { AppEnv } from '../app-env.ts';
import type { EstateScope } from '../db/scope.ts';
import type { Context, MiddlewareHandler } from 'hono';

// The tenant guard and the per-client scope inside it.
//
// Every account, whatever its role, acts in one organization (the request
// context's `organizationId`), and the guard runs for every one of them: a
// request whose path names a record — a tree node, a record placed under a
// client, or one of the organization's own records (a preset, a custom type, a
// checklist template, a stock place, a webhook, a member) — is answered with
// the same 404 a missing record gets when that record belongs to another
// organization. One indexed read finds the organization of the record's client
// (`organizationOfClient`); a request's placing is worked out once and kept on
// the context, so the archive guard after this one reads the same answer
// without asking again.
//
// Per-client access scope (groundwork). An account limited to one client (its
// membership's `client_scope`, 0106) may read and write only that client's
// data; every other account — owner, admin, and the default unscoped user —
// passes the scope straight through once the tenant guard above has let it in.
//
// Enforcement is one place, in three parts:
//   - a tree node on a client/property/room/rack/item/drop path is resolved
//     to its owning client (worker/db/paths.ts, whose first path entry is
//     always the client) and compared with the scope;
//   - a record addressed by its own id (a photo, a note, a link, a VLAN, a
//     pathway, a floor and its shapes, a checklist and its steps, an article,
//     a record, a view, a reservation, a share link, a vault entry), or by its
//     kind and then its id (a node's tags, its responsible person and its
//     relationships), is placed under its client by worker/db/ownership.ts and
//     compared the same way;
//   - the account-wide routes — the estate reads and the administration that
//     could widen or step past a scope — are refused outright.
// A node or record under another client, or one that does not exist, answers
// the same 404 a missing row would, so a scoped account cannot even tell
// another client's ids apart. Anything else that carries an id and is not a
// node, a placed record, or an open route is refused rather than let through,
// so a new record kind cannot reach across clients by omission.
//
// The estate reads (search, the Resources tables, the global history, the
// dashboard and its attention lists, the export, the sync manifest, the
// property map and its list) are not refused: each answers a limited account
// with its client's rows alone, through worker/db/scope.ts's scopedPrepare.
//

const GROUP_TYPE: Readonly<Record<string, NodeType>> = {
  clients: 'client',
  properties: 'property',
  rooms: 'room',
  racks: 'rack',
  items: 'item',
  drops: 'drop',
};

/**
 * What a 404 calls a record the path names, by its group: the word the route
 * itself used for a missing one before the guard answered for every account. A
 * record of another organization gets exactly the same answer as one that is
 * not there.
 */
const GROUP_NOUN: Readonly<Record<string, string>> = {
  clients: 'Client',
  properties: 'Property',
  rooms: 'Room',
  racks: 'Rack',
  items: 'Device',
  drops: 'Cable run',
  presets: 'Preset',
  'custom-types': 'Custom asset type',
  'checklist-templates': 'Checklist template',
  'stock-places': 'Stock place',
  webhooks: 'Webhook',
  users: 'User',
  invitations: 'Invitation',
  backups: 'Backup destination',
};
/** What a 404 calls a record of a group without a word of its own. */
const RECORD = 'Record';

/**
 * `/api/<group>/<id>` at the start of the path; the id may carry more segments
 * after it. `typedId` is the segment after the id, which the annotation routes
 * need because they name the kind of record before its id
 * (`/api/annotations/<type>/<id>/tags`); every other group ignores it.
 */
const RECORD_PATH = /^\/api\/(?<group>[a-z-]+)\/(?<id>[^/]+)(?:\/(?<typedId>[^/]+))?/u;

/**
 * Routes with no client's data in them, which a scoped account keeps: the
 * shared device library and its makes, address lookup, and the account's own
 * profile, sessions, tokens, avatar, and second factor.
 */
const OPEN_TO_SCOPED = [
  /^\/api\/presets(?:\/|$)/u,
  /^\/api\/items\/makes$/u,
  /^\/api\/geocode\//u,
  /^\/api\/users\/me(?:\/|$)/u,
  // The report's branding and section defaults are the account's, not a
  // client's; the route itself lets only an unscoped manager change them.
  /^\/api\/report-settings(?:\/|$)/u,
  // The estate reads that name a kind rather than a record after `/api/`: each
  // answers a limited account with its client's rows alone.
  /^\/api\/resources(?:\/|$)/u,
  /^\/api\/sync\/manifest$/u,
  /^\/api\/map\/properties$/u,
];
/** Another account's picture, drawn beside its history rows. */
const AVATAR = /^\/api\/users\/[^/]+\/avatar$/u;
/**
 * The account's stock places. Reading the list is open to a limited account —
 * the places hold no client's data, and the account needs their names to read
 * its own devices' stock facts, while the devices the answer lists are narrowed
 * to its client by worker/db/scope.ts. Changing the list is account-wide and
 * refused below.
 */
const STOCK_PLACES_LIST = /^\/api\/stock-places$/u;
/**
 * The account's checklist templates: read by a limited account, which starts
 * its own client's checklists from them; changed only by an unscoped manager,
 * so every write is refused below.
 */
const CHECKLIST_TEMPLATES = /^\/api\/checklist-templates(?:\/|$)/u;

/**
 * Routes that read or change the whole account rather than one client's
 * data: the estate-wide reads (export, search, the Resources tables, the
 * global history, the dashboard, the sync manifest, the audit log) and the
 * administration that could widen a scope or reach past it (accounts,
 * webhooks, key rotation, revoking every share, creating a client the
 * account could not then reach).
 */
const ACCOUNT_WIDE = [
  /^\/api\/(?:audit|webhooks|users|invitations|organization|platform)(?:\/|$)/u,
  /^\/api\/credentials\/rotate$/u,
  /^\/api\/shares\/revoke-all$/u,
  // The stock places are the account's own list of warehouses and vans; only
  // the read above is open to a limited account.
  /^\/api\/stock-places(?:\/|$)/u,
  // The checklist templates are the account's procedures; only the reads above
  // are open to a limited account.
  CHECKLIST_TEMPLATES,
  // Every import batch, and a migration that makes clients of its own; a
  // limited account lists and starts its client's under
  // /api/clients/:id/imports.
  /^\/api\/imports$/u,
];

/**
 * Route groups addressed by a record's id that the guard lets through without
 * placing the record, each with the reason its handlers keep organizations
 * apart on their own. There is none today: every group is placed by
 * worker/db/paths.ts or worker/db/ownership.ts, and a new one belongs there.
 * test/isolation.test.ts holds the app's routes to this list.
 */
export const UNPLACED_GROUPS: ReadonlyMap<string, string> = new Map<string, string>();

const SCOPE_REFUSAL = 'This route is not available to an account limited to one client';

function openToScoped(method: string, pathname: string): boolean {
  return (
    OPEN_TO_SCOPED.some((route) => route.test(pathname)) ||
    (method === 'GET' &&
      (AVATAR.test(pathname) ||
        STOCK_PLACES_LIST.test(pathname) ||
        CHECKLIST_TEMPLATES.test(pathname)))
  );
}

function accountWide(method: string, pathname: string): boolean {
  return (
    ACCOUNT_WIDE.some((route) => route.test(pathname)) ||
    (method === 'POST' && pathname === '/api/clients')
  );
}

/**
 * What a request's path addresses, placed under its client and property.
 * `none`: the path names no record (`/api/clients`, `/api/search`, a word where
 * an id would be, as in `/api/items/makes` or `/api/users/me`). `unplaced`: it
 * names one of a kind neither the path module nor the ownership module can
 * place, with its group; the tenant guard refuses it. `placed`: a tree node or
 * a placed record, with where it sits — null when there is no such row.
 * `organization`: one of an organization's own records (worker/db/ownership.ts
 * ORGANIZATION_OF), with the group it is in. `what` is the word a 404 uses for
 * it. The tenant guard, the client scope (above), and the archive guard
 * (archive-guard.ts) all read requests through this, so they can never disagree
 * about what a path is under.
 */
export type RequestPlace =
  | { readonly kind: 'none' }
  | { readonly kind: 'unplaced'; readonly group: string }
  | {
      readonly kind: 'placed';
      readonly what: string;
      readonly place: RecordPlace | null;
    }
  | { readonly kind: 'organization'; readonly group: string; readonly id: string };

/** Whether a path segment can be a record's id: every id of this API is a UUID. */
function isRecordId(segment: string): boolean {
  return z.safeParse(idSchema, segment).success;
}

export async function placeOfRequest(db: D1Database, pathname: string): Promise<RequestPlace> {
  const match = RECORD_PATH.exec(pathname);
  const group = match?.groups?.['group'];
  const rawId = match?.groups?.['id'];
  if (group === undefined || rawId === undefined) {
    return { kind: 'none' };
  }
  const id = decoded(rawId);
  const rawTypedId = match?.groups?.['typedId'];
  const typedId = rawTypedId === undefined ? undefined : decoded(rawTypedId);
  const type = GROUP_TYPE[group];
  const what = GROUP_NOUN[group] ?? RECORD;
  // A segment that does not even decode names no row there can be.
  if (id === null || typedId === null) {
    return { kind: 'placed', what, place: null };
  }
  // The annotation routes name a kind before the id; every other group's
  // second segment is the id itself, and a word there names a route.
  if (!isRecordId((isTypedRecordGroup(group) ? typedId : id) ?? '')) {
    return { kind: 'none' };
  }
  if (isOrganizationRecordGroup(group)) {
    return { kind: 'organization', group, id };
  }
  if (type === undefined && !isOwnedRecordGroup(group)) {
    return { kind: 'unplaced', group };
  }
  return {
    kind: 'placed',
    what,
    place:
      type === undefined
        ? await owningPlaceOf(db, group, id, typedId)
        : placeOfPath(await pathFor(db, type, id)),
  };
}

/**
 * The request's placing, worked out once per request and kept on the
 * context: the tenant guard, the client scope, and the archive guard each
 * ask, and the answer cannot change between them.
 */
export async function placeOfContext(c: Context<AppEnv>): Promise<RequestPlace> {
  const known = c.get('requestPlace');
  if (known !== undefined) {
    return known;
  }
  const placed = await placeOfRequest(c.env.DB, c.req.path);
  c.set('requestPlace', placed);
  return placed;
}

/**
 * Whether the request may reach `clientId`: a client of its organization and,
 * for an account limited to one client, that client. The check behind every
 * client a body or a query names (the tenant guard checks the path), so another
 * organization's client is answered as if it were not there.
 */
export async function canReach(c: Context<AppEnv>, clientId: string): Promise<boolean> {
  return (
    canReachClient(c.get('user'), clientId) &&
    (await organizationOfClient(c.env.DB, clientId)) === c.get('organizationId')
  );
}

/** What an estate read is narrowed to: the request's organization, and the client its account is limited to. */
export function estateScope(c: Context<AppEnv>): EstateScope {
  return { organizationId: c.get('organizationId'), clientId: c.get('user').clientScope };
}

/**
 * Whether a placed request is inside the session's organization: a record under
 * a client is when its client is the organization's (a record that outlived its
 * client, a recycle bin entry, names its organization itself); an
 * organization's own record is when it is that organization's. A record of a
 * kind nothing here can place is inside no organization, unless its group is a
 * named exception (UNPLACED_GROUPS): a route group nobody listed is refused to
 * every account, not only to a limited one.
 */
async function insideOrganization(
  c: Context<AppEnv>,
  placed: RequestPlace,
): Promise<{ readonly inside: boolean; readonly what: string }> {
  const organizationId = c.get('organizationId');
  if (placed.kind === 'organization') {
    return {
      inside: await belongsToOrganization(c.env.DB, placed.group, placed.id, organizationId),
      what: GROUP_NOUN[placed.group] ?? RECORD,
    };
  }
  if (placed.kind === 'unplaced') {
    return { inside: UNPLACED_GROUPS.has(placed.group), what: RECORD };
  }
  if (placed.kind === 'none') {
    return { inside: true, what: RECORD };
  }
  if (placed.place === null) {
    return { inside: false, what: placed.what };
  }
  const owner =
    placed.place.organizationId ??
    (await organizationOfClient(c.env.DB, placed.place.clientId)) ??
    (await organizationOfDeletedClient(c.env.DB, placed.place.clientId));
  return { inside: owner === organizationId, what: placed.what };
}

/** A path segment decoded, or null when its percent-escapes are malformed. */
function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export const enforceClientScope: MiddlewareHandler<AppEnv> = async (c, next) => {
  const placed = await placeOfContext(c);
  const tenancy = await insideOrganization(c, placed);
  if (!tenancy.inside) {
    throw notFound(tenancy.what);
  }
  const user = c.get('user');
  if (user.clientScope === null) {
    await next();
    return;
  }
  const pathname = c.req.path;
  const method = c.req.method;
  if (openToScoped(method, pathname)) {
    await next();
    return;
  }
  if (accountWide(method, pathname)) {
    throw forbidden(SCOPE_REFUSAL);
  }
  if (placed.kind === 'unplaced' || placed.kind === 'organization') {
    throw forbidden(SCOPE_REFUSAL);
  }
  if (
    placed.kind === 'placed' &&
    (placed.place === null || !canReachClient(user, placed.place.clientId))
  ) {
    throw notFound(placed.what);
  }
  await next();
};
