// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { indexClient } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { feedOf, outletRows } from '../../shared/power.ts';
import { powerFeedInputSchema } from '../../shared/schemas/power.ts';
import { itemPaths } from '../../shared/tree.ts';
import { getClient } from '../db/clients.ts';
import { pathForItem } from '../db/paths.ts';
import {
  createPowerFeed,
  deletePowerFeed,
  getPowerFeed,
  listPowerFeedsByClient,
} from '../db/power.ts';
import { clientTree } from '../db/tree.ts';
import { assertDevicesWritable } from '../http/archive-guard.ts';
import { notFound } from '../http/errors.ts';
import { replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody } from '../http/validate.ts';
import { logPowerFeed } from './history.ts';
import { assertPowerFeed } from './rules.ts';
import type { PowerFeed, PowerFeedView } from '../../shared/schemas/power.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';

// Which outlet powers which device, scoped to a client:
//   GET    /api/clients/:id/power   every feed, with both devices named and placed
//   POST   /api/clients/:id/power   plug a device into an outlet (shared rules decide)
//   GET    /api/items/:id/power     what feeds this device, and what its outlets feed
//   DELETE /api/power/:id
// Deleting a client, a source, or a fed device removes the feeds through
// the foreign keys; a source that loses the outlet a feed sits on has that
// feed removed by worker/routes/device-change.ts.

export const powerRoutes = new Hono<AppEnv>();

/** The feeds of a client as the list shows them: names and paths from one tree read. */
function viewFeeds(tree: ClientTree, feeds: readonly PowerFeed[]): PowerFeedView[] {
  const paths = itemPaths(tree);
  return feeds.map((feed) => {
    const sourcePath = paths.get(feed.sourceItemId) ?? [];
    const fedPath = paths.get(feed.fedItemId) ?? [];
    return {
      feed,
      sourceName: sourcePath.at(-1)?.name ?? '',
      sourcePath,
      fedName: fedPath.at(-1)?.name ?? '',
      fedPath,
    };
  });
}

powerRoutes.get('/clients/:id/power', async (c) => {
  const id = c.req.param('id');
  const tree = await clientTree(c.env.DB, id);
  if (tree === null) {
    throw notFound('Client');
  }
  return c.json({ feeds: viewFeeds(tree, await listPowerFeedsByClient(c.env.DB, id)) });
});

powerRoutes.post('/clients/:id/power', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, powerFeedInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getPowerFeed(c.env.DB, at),
    { clientId: id },
  );
  if (replay !== null) {
    return c.json({ feed: replay });
  }
  await assertDevicesWritable(c.env.DB, c.get('organizationId'), [
    input.sourceItemId,
    input.fedItemId,
  ]);
  await assertPowerFeed(c.env.DB, id, input);
  const feed = await createPowerFeed(c.env.DB, id, input, given ?? undefined);
  await logPowerFeed(c, 'power_connected', feed);
  return c.json({ feed }, HTTP_STATUS.CREATED);
});

powerRoutes.get('/items/:id/power', async (c) => {
  const id = c.req.param('id');
  const path = await pathForItem(c.env.DB, id);
  const clientId = path?.[0]?.id;
  if (path === null || clientId === undefined) {
    throw notFound('Device');
  }
  const tree = await clientTree(c.env.DB, clientId);
  if (tree === null) {
    throw notFound('Device');
  }
  const index = indexClient(tree);
  const feeds = await listPowerFeedsByClient(c.env.DB, clientId);
  const feed = feedOf(feeds, id);
  return c.json({
    fedBy:
      feed === undefined
        ? null
        : {
            feedId: feed.id,
            sourceItemId: feed.sourceItemId,
            sourceName: index.items.get(feed.sourceItemId)?.name ?? '',
            outlet: feed.outlet,
          },
    outlets: outletRows(index, feeds, id),
  });
});

powerRoutes.delete('/power/:id', async (c) => {
  const id = c.req.param('id');
  const feed = await getPowerFeed(c.env.DB, id);
  if (feed === null || !(await deletePowerFeed(c.env.DB, id))) {
    throw notFound('Power feed');
  }
  await logPowerFeed(c, 'power_disconnected', feed);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
