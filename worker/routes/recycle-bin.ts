// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { indexClient, validateConnection } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { powerFeedRefusal } from '../../shared/power.ts';
import { canDeleteNode, canManageUsers } from '../../shared/roles.ts';
import { cableDropPatchSchema } from '../../shared/schemas/cable-drop.ts';
import { clientPatchSchema } from '../../shared/schemas/client.ts';
import { itemPatchSchema } from '../../shared/schemas/item.ts';
import { propertyPatchSchema } from '../../shared/schemas/property.ts';
import { rackPatchSchema } from '../../shared/schemas/rack.ts';
import { roomPatchSchema } from '../../shared/schemas/room.ts';
import { getDrop } from '../db/cable-drops.ts';
import { deleteConnection, listConnectionsByClient } from '../db/connections.ts';
import { getChange } from '../db/history.ts';
import { getOrganization } from '../db/organizations.ts';
import { pathFor } from '../db/paths.ts';
import { deletePowerFeed, listPowerFeedsByClient } from '../db/power.ts';
import {
  deleteEntry,
  entryPropertyCount,
  getEntry,
  listBin,
  RestoreBlocked,
  type RestoredRow,
  restoreEntry,
} from '../db/recycle-bin.ts';
import { nowSeconds } from '../db/time.ts';
import { clientTree } from '../db/tree.ts';
import { assertWritableNow } from '../http/archive-guard.ts';
import { canReach, estateScope } from '../http/client-scope.ts';
import { AppError, conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { assertPropertyAvailable, organizationRetentionDays } from '../http/plan.ts';
import { patchClient } from './clients.ts';
import { patchDrop } from './drops.ts';
import { logChange, logLink, logPowerFeed } from './history.ts';
import { patchItem } from './items.ts';
import { patchProperty } from './properties.ts';
import { patchRack } from './racks.ts';
import { patchRoom } from './rooms.ts';
import { assertRunLink, syncRunLink } from './run-links.ts';
import type { Change } from '../../shared/schemas/history.ts';
import type {
  RestoreLeftOut,
  RestoreResult,
  RevertResult,
} from '../../shared/schemas/recycle-bin.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The recycle bin and version restore:
//   GET    /api/recycle-bin              what was deleted and can still come back, newest first
//   POST   /api/recycle-bin/:id/restore  put a node and everything its delete took with it back
//   DELETE /api/recycle-bin/:id          purge an entry now (a manager)
//   POST   /api/changes/:id/revert       roll an edit back to the values before it
// A scoped account sees and restores only its own client's entries (the
// scope middleware places an entry by its client, and the list is filtered
// here); restoring takes the same role deleting did. A revert goes through
// the node's own edit path, so every rule the form is held to holds here.
// A restore is judged by the same rules once its rows are back:
// a link whose port another link took meanwhile, or a feed whose outlet
// went to another device, is removed and counted rather than kept twice;
// and a run with a device at both ends makes its link again, since the
// delete took that link with the run.

export const recycleBinRoutes = new Hono<AppEnv>();

/** The words of a restore's history row: what came back and what could not. */
function restoredSummary(entry: { summary: string }, result: RestoreResult): string {
  const parts = [entry.summary === '' ? 'Restored' : `Restored with ${entry.summary}`];
  for (const left of result.leftOut) {
    parts.push(
      `${String(left.count)} ${left.what} left out: what they pointed at is gone, or their place has since been taken`,
    );
  }
  return parts.join('; ');
}

const NO_LONGER_FITS = 'it no longer fits after its time in the recycle bin';

/** Two left-out lists as one, the counts of a kind added up. */
function addLeftOut(
  first: readonly RestoreLeftOut[],
  second: readonly RestoreLeftOut[],
): RestoreLeftOut[] {
  const counts = new Map<string, number>();
  for (const { what, count } of [...first, ...second]) {
    counts.set(what, (counts.get(what) ?? 0) + count);
  }
  return [...counts].map(([what, count]) => ({ what, count }));
}

/**
 * Judge what a restore put back by the shared rules: the links and
 * power feeds that came back with a device, against what the client holds
 * now; and the runs that came back, which make their link again. What the
 * rules refuse is removed and counted, as a row with a missing target is.
 */
async function reconcileRestored(
  c: Context<AppEnv>,
  clientId: string,
  rowsBack: readonly RestoredRow[],
): Promise<RestoreLeftOut[]> {
  const tree = await clientTree(c.env.DB, clientId);
  if (tree === null) {
    return [];
  }
  const index = indexClient(tree);
  const back = (table: string): Set<string> =>
    new Set(rowsBack.filter((row) => row.table === table).map((row) => row.id));
  const leftOut = new Map<string, number>();
  const count = (what: string): void => {
    leftOut.set(what, (leftOut.get(what) ?? 0) + 1);
  };
  let connections = await listConnectionsByClient(c.env.DB, clientId);
  for (const link of connections.filter((entry) => back('connections').has(entry.id))) {
    const { id: _id, clientId: _client, createdAt: _made, updatedAt: _changed, ...input } = link;
    const others = connections.filter((entry) => entry.id !== link.id);
    if (validateConnection(index, others, input) !== null) {
      await deleteConnection(c.env.DB, link.id);
      await logLink(c, 'unlinked', link, NO_LONGER_FITS);
      connections = others;
      count('links');
    }
  }
  let feeds = await listPowerFeedsByClient(c.env.DB, clientId);
  for (const feed of feeds.filter((entry) => back('power_feeds').has(entry.id))) {
    const others = feeds.filter((entry) => entry.id !== feed.id);
    const refusal = powerFeedRefusal(index, others, {
      sourceItemId: feed.sourceItemId,
      outlet: feed.outlet,
      fedItemId: feed.fedItemId,
    });
    if (refusal !== null) {
      await deletePowerFeed(c.env.DB, feed.id);
      await logPowerFeed(c, 'power_disconnected', feed, NO_LONGER_FITS);
      feeds = others;
      count('power feeds');
    }
  }
  for (const id of back('cable_drops')) {
    const drop = await getDrop(c.env.DB, id);
    if (drop === null) {
      continue;
    }
    try {
      await assertRunLink(c.env.DB, drop);
    } catch (error) {
      if (error instanceof AppError) {
        count('links');
        continue;
      }
      throw error;
    }
    await syncRunLink(c, clientId, drop);
  }
  return [...leftOut].map(([what, total]) => ({ what, count: total }));
}

recycleBinRoutes.get('/recycle-bin', async (c) =>
  c.json({
    entries: await listBin(
      c.env.DB,
      c.env.PHOTOS,
      estateScope(c),
      await organizationRetentionDays(c.env.DB, c.get('organizationId'), c.get('config').tiers),
    ),
  }),
);

recycleBinRoutes.post('/recycle-bin/:id/restore', async (c) => {
  const entry = await getEntry(c.env.DB, c.req.param('id'));
  if (entry === null) {
    throw notFound('Recycle bin entry');
  }
  const user = c.get('user');
  if (!canDeleteNode(user.role, entry.nodeType)) {
    throw forbidden('Only an account that could delete this can restore it');
  }
  // The properties it brings back count against the plan's cap.
  const properties = await entryPropertyCount(c.env.DB, entry.id);
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (properties > 0 && organization !== null) {
    await assertPropertyAvailable(
      c.env.DB,
      organization,
      c.get('config').tiers,
      nowSeconds(),
      properties,
    );
  }
  let outcome: { restored: number; leftOut: RestoreResult['leftOut']; rowsBack: RestoredRow[] };
  try {
    outcome = await restoreEntry(c.env.DB, c.get('organizationId'), entry);
  } catch (error) {
    if (error instanceof RestoreBlocked) {
      throw conflict(error.message);
    }
    throw error;
  }
  const path = await pathFor(c.env.DB, entry.nodeType, entry.nodeId);
  if (path === null) {
    throw new Error('The restored node has no path');
  }
  const judged = await reconcileRestored(c, entry.clientId, outcome.rowsBack);
  const result: RestoreResult = {
    path,
    restored: outcome.restored,
    leftOut: addLeftOut(outcome.leftOut, judged),
  };
  await logChange(c, {
    action: 'restored',
    type: entry.nodeType,
    id: entry.nodeId,
    path,
    summary: restoredSummary(entry, result),
  });
  return c.json(result);
});

recycleBinRoutes.delete('/recycle-bin/:id', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or owner can purge the recycle bin');
  }
  if (!(await deleteEntry(c.env.DB, c.env.PHOTOS, c.req.param('id')))) {
    throw notFound('Recycle bin entry');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

const MISFIT =
  'The values this edit replaced no longer fit the form, so it cannot be reverted here';

/** Put the values an edit replaced back through the node's own edit path, recorded as a revert. */
async function revert(c: Context<AppEnv>, change: Change): Promise<void> {
  const { nodeType: type, nodeId: id, before } = change;
  const parsed = <T>(schema: z.ZodMiniType<T>): T => {
    const result = z.safeParse(schema, before);
    if (!result.success) {
      throw invalid(MISFIT);
    }
    return result.data;
  };
  switch (type) {
    case 'client': {
      await patchClient(c, id, parsed(clientPatchSchema), 'reverted');
      return;
    }
    case 'property': {
      await patchProperty(c, id, parsed(propertyPatchSchema), 'reverted');
      return;
    }
    case 'room': {
      await patchRoom(c, id, parsed(roomPatchSchema), 'reverted');
      return;
    }
    case 'rack': {
      await patchRack(c, id, parsed(rackPatchSchema), 'reverted');
      return;
    }
    case 'item': {
      await patchItem(c, id, parsed(itemPatchSchema), 'reverted');
      return;
    }
    case 'drop': {
      await patchDrop(c, id, parsed(cableDropPatchSchema), 'reverted');
    }
  }
}

recycleBinRoutes.post('/changes/:id/revert', async (c) => {
  const change = await getChange(c.env.DB, c.req.param('id'));
  const client = change?.path[0]?.id;
  if (change === null || client === undefined || !(await canReach(c, client))) {
    throw notFound('Change');
  }
  // The change names the client it was made under; its node may be another's by now.
  const at = await pathFor(c.env.DB, change.nodeType, change.nodeId);
  if (at === null) {
    throw notFound(`The ${change.nodeType}`);
  }
  await assertWritableNow(c, at);
  if (change.action !== 'updated' && change.action !== 'reverted') {
    throw invalid('Only an edit can be reverted');
  }
  const fields = Object.keys(change.before);
  if (fields.length === 0) {
    throw invalid(
      'This edit was recorded before reverts existed, so the values it replaced are not known',
    );
  }
  await revert(c, change);
  const path = await pathFor(c.env.DB, change.nodeType, change.nodeId);
  if (path === null) {
    throw notFound(`The ${change.nodeType}`);
  }
  const result: RevertResult = { path, fields };
  return c.json(result);
});
