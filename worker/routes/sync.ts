// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { OFFLINE_BUNDLE_MEDIA_LIMIT, SYNC_MANIFEST_LIMIT } from '../../shared/constants.ts';
import { timestampSchema } from '../../shared/schemas/common.ts';
import { type OfflineBundle, type SyncManifest } from '../../shared/schemas/sync.ts';
import { listCurrentAttachmentsUnder } from '../db/attachments.ts';
import { getAuditWalk, listAuditNodes } from '../db/audit-walk.ts';
import { listChecklistsUnder } from '../db/checklists.ts';
import { getClient } from '../db/clients.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { listContactsUnder } from '../db/contacts.ts';
import { getSealedCredentials, listSealedItemsUnder } from '../db/credentials.ts';
import { listCustomTypes } from '../db/custom-types.ts';
import { listNotesUnder, listPinnedOn } from '../db/notes.ts';
import { pathForProperty } from '../db/paths.ts';
import { listCurrentPhotosUnder } from '../db/photos.ts';
import { listPowerFeedsByClient } from '../db/power.ts';
import { getProperty } from '../db/properties.ts';
import { listRecords } from '../db/records.ts';
import { listSignoffsUnder } from '../db/signoffs.ts';
import { changedSince, deletedSince, touchedSince } from '../db/sync.ts';
import { nowIso } from '../db/time.ts';
import { clientTree } from '../db/tree.ts';
import { listVlansUnder } from '../db/vlans.ts';
import { estateScope } from '../http/client-scope.ts';
import { invalid, notFound } from '../http/errors.ts';
import type { RoomTree } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';

// The two reads that keep an offline copy honest.
//
//   GET /api/sync/manifest?since=<iso>   what has moved since a moment
//   GET /api/properties/:id/offline      one property's whole record
//
// Both are ordinary session-protected reads. Neither touches
// `item_credentials`, `property_access`, `api_tokens`, or `webhooks`, so no
// credential, access code, or secret can reach a device's copy — the same
// rule every other read obeys, stated here because this is the one reply
// that carries a whole property at once.

export const syncRoutes = new Hono<AppEnv>();

/** `since` must be a timestamp; without one there is nothing to compare against. */
const sinceSchema = timestampSchema;

syncRoutes.get('/sync/manifest', async (c) => {
  const since = c.req.query('since');
  if (since === undefined) {
    throw invalid('A manifest needs `since`, the time of the last one');
  }
  const from = z.parse(sinceSchema, since);
  const at = nowIso();
  // The organization's movement alone; a limited account's manifest reports its
  // own client's alone.
  const scope = estateScope(c);
  const [changed, deleted, touched] = await Promise.all([
    changedSince(c.env.DB, from, SYNC_MANIFEST_LIMIT + 1, scope),
    deletedSince(c.env.DB, from, SYNC_MANIFEST_LIMIT + 1, scope),
    touchedSince(c.env.DB, from, SYNC_MANIFEST_LIMIT + 1, scope),
  ]);
  const truncated =
    changed.length > SYNC_MANIFEST_LIMIT ||
    deleted.length > SYNC_MANIFEST_LIMIT ||
    touched.length > SYNC_MANIFEST_LIMIT;
  const body: SyncManifest = {
    at,
    changed: changed.slice(0, SYNC_MANIFEST_LIMIT),
    deleted: deleted.slice(0, SYNC_MANIFEST_LIMIT),
    touched: touched.slice(0, SYNC_MANIFEST_LIMIT),
    truncated,
  };
  return c.json(body);
});

syncRoutes.get('/properties/:id/offline', async (c) => {
  const id = c.req.param('id');
  const property = await getProperty(c.env.DB, id);
  const path = await pathForProperty(c.env.DB, id);
  const clientId = path?.[0]?.id;
  if (property === null || path === null || clientId === undefined) {
    throw notFound('Property');
  }
  const at = nowIso();
  const [
    tree,
    vlans,
    contacts,
    checklists,
    notes,
    connections,
    feeds,
    photos,
    attachments,
    sealed,
    access,
    clientFlags,
    client,
    audit,
    auditNodes,
  ] = await Promise.all([
    clientTree(c.env.DB, clientId),
    listVlansUnder(c.env.DB, 'property', id),
    listContactsUnder(c.env.DB, 'property', id),
    listChecklistsUnder(c.env.DB, 'property', id),
    listNotesUnder(c.env.DB, 'property', id),
    listConnectionsByClient(c.env.DB, clientId),
    listPowerFeedsByClient(c.env.DB, clientId),
    listCurrentPhotosUnder(c.env.DB, 'property', id, OFFLINE_BUNDLE_MEDIA_LIMIT + 1),
    listCurrentAttachmentsUnder(c.env.DB, 'property', id, OFFLINE_BUNDLE_MEDIA_LIMIT + 1),
    listSealedItemsUnder(c.env.DB, 'property', id),
    getSealedCredentials(c.env.DB, id, 'property_access'),
    listPinnedOn(c.env.DB, [clientId]),
    getClient(c.env.DB, clientId),
    getAuditWalk(c.env.DB, id),
    listAuditNodes(c.env.DB, id),
  ]);
  const branch = tree?.properties.find((entry) => entry.property.id === id);
  if (branch === undefined) {
    throw notFound('Property');
  }
  // A signed checklist travels with its sign-offs, so the kept copy shows it
  // locked and nothing is queued against it to be refused later.
  const signoffs = await listSignoffsUnder(c.env.DB, 'property', id);
  // Links and power feeds are kept per client, so only the ones with both
  // ends inside this property belong in its bundle.
  const itemIds = new Set(itemIdsIn(branch.rooms));
  const body: OfflineBundle = {
    at,
    property,
    ...(client === null ? {} : { client }),
    path,
    rooms: [...branch.rooms],
    records: await listRecords(c.env.DB, clientId, id),
    customTypes: await listCustomTypes(c.env.DB, c.get('organizationId')),
    vlans,
    contacts,
    checklists: checklists.map((list) => ({
      checklist: list.checklist,
      items: [...list.items],
      signoffs: signoffs
        .filter((entry) => entry.signoff.checklistId === list.checklist.id)
        .map((entry) => entry.signoff),
    })),
    notes,
    clientFlags,
    connections: connections.filter(
      (link) => itemIds.has(link.a.itemId) && itemIds.has(link.b.itemId),
    ),
    power: feeds.filter((feed) => itemIds.has(feed.sourceItemId) && itemIds.has(feed.fedItemId)),
    photos: photos.slice(0, OFFLINE_BUNDLE_MEDIA_LIMIT),
    attachments: attachments.slice(0, OFFLINE_BUNDLE_MEDIA_LIMIT),
    sealed: sealed.map((row) => ({ itemId: row.itemId, updatedAt: row.updatedAt })),
    access:
      access === null
        ? { stored: false, updatedAt: null }
        : { stored: true, updatedAt: access.updatedAt },
    truncated:
      photos.length > OFFLINE_BUNDLE_MEDIA_LIMIT || attachments.length > OFFLINE_BUNDLE_MEDIA_LIMIT,
    ...(audit === null ? {} : { auditWalk: { audit, nodes: auditNodes } }),
  };
  return c.json(body);
});

/** Every device in a property's rooms and racks, however deep the rooms nest. */
function itemIdsIn(rooms: readonly RoomTree[]): string[] {
  return rooms.flatMap((room) => [
    ...room.items.map((item) => item.id),
    ...room.racks.flatMap((rack) => rack.items.map((item) => item.id)),
    ...itemIdsIn(room.rooms),
  ]);
}
