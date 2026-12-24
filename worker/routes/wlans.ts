// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, wlanChanges } from '../../shared/history.ts';
import { describeWlan, wlanInputSchema, wlanPatchSchema } from '../../shared/schemas/wlan.ts';
import { getVlan } from '../db/vlans.ts';
import {
  createWlan,
  deleteWlan,
  detachWlan,
  getWlan,
  listWlans,
  updateWlan,
  wlanIdWithSsid,
} from '../db/wlans.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange, nodeFromParams } from './history.ts';
import type { AppEnv } from '../app-env.ts';

// The WLAN table of a client:
//   GET    /api/clients/:id/wlans   the client's WLANs, by SSID
//   POST   /api/clients/:id/wlans   { ssid, band, security, vlanId, hidden, notes } → { wlan }
//   GET    /api/wlans/:id           one WLAN
//   PATCH  /api/wlans/:id           any of those fields
//   DELETE /api/wlans/:id           and it leaves the devices that named it
// An SSID the client already has is a 409 rather than a second row, from
// either a create or an edit; a VLAN from another client is refused rather
// than stored, since a WLAN lands on a VLAN of its own client. Removing a
// WLAN first takes it out of every access point that broadcast it and every
// wireless port that joined it, so nothing is left pointing at a row that has
// gone. Every write is a change-history entry on the client.

export const wlanRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients}/:id/wlans';

/** The SSID must be free on this client, unless the row that holds it is this one. */
async function requireFreeSsid(
  db: D1Database,
  clientId: string,
  ssid: string,
  ownId: string | null,
): Promise<void> {
  const holder = await wlanIdWithSsid(db, clientId, ssid);
  if (holder !== null && holder !== ownId) {
    throw conflict(`An SSID called ${ssid} is already on this client`);
  }
}

/** A WLAN lands on a VLAN of its own client, or on none at all. */
async function requireOwnVlan(
  db: D1Database,
  clientId: string,
  vlanId: string | null,
): Promise<void> {
  if (vlanId === null) {
    return;
  }
  const vlan = await getVlan(db, vlanId);
  if (vlan?.clientId !== clientId) {
    throw invalid('That VLAN is not one of this client’s');
  }
}

wlanRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  return c.json({ wlans: await listWlans(c.env.DB, node.id) });
});

wlanRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, wlanInputSchema);
  const node = await nodeFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getWlan(c.env.DB, at), {
    clientId: node.id,
  });
  if (replay !== null) {
    return c.json({ wlan: replay });
  }
  await requireFreeSsid(c.env.DB, node.id, input.ssid, null);
  await requireOwnVlan(c.env.DB, node.id, input.vlanId);
  const wlan = await createWlan(c.env.DB, node.id, input, given ?? undefined);
  await logChange(c, {
    action: 'wlan_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: describeWlan(wlan),
  });
  return c.json({ wlan }, HTTP_STATUS.CREATED);
});

wlanRoutes.get('/wlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const wlan = await getWlan(c.env.DB, id);
  if (wlan === null) {
    throw notFound('WLAN');
  }
  return c.json({ wlan });
});

wlanRoutes.patch('/wlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, wlanPatchSchema);
  const existing = await getWlan(c.env.DB, id);
  if (existing === null) {
    throw notFound('WLAN');
  }
  if (patch.ssid !== undefined) {
    await requireFreeSsid(c.env.DB, existing.clientId, patch.ssid, id);
  }
  if (patch.vlanId !== undefined) {
    await requireOwnVlan(c.env.DB, existing.clientId, patch.vlanId);
  }
  const wlan = await orStale(
    await updateWlan(c.env.DB, id, patch, ifMatch(c)),
    async () => await getWlan(c.env.DB, id),
  );
  const fields = wlanChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      action: 'wlan_edited',
      type: 'client',
      id: existing.clientId,
      summary: `${describeWlan(wlan)}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ wlan });
});

wlanRoutes.delete('/wlans/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await assertFreshBefore(c, async () => await getWlan(c.env.DB, id));
  const existing = await getWlan(c.env.DB, id);
  if (existing === null) {
    throw notFound('WLAN');
  }
  // Take it off the devices first: a device naming a WLAN that has gone would
  // read as a network nobody can open.
  const detached = await detachWlan(c.env.DB, existing.clientId, id);
  const wlan = await deleteWlan(c.env.DB, id);
  if (wlan === null) {
    throw notFound('WLAN');
  }
  await logChange(c, {
    action: 'wlan_removed',
    type: 'client',
    id: wlan.clientId,
    summary:
      detached === 0
        ? describeWlan(wlan)
        : `${describeWlan(wlan)} · taken off ${String(detached)} device${detached === 1 ? '' : 's'}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
