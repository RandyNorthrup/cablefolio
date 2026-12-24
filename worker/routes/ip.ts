// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { changedLabels, reservationChanges } from '../../shared/history.ts';
import { ipReservationInputSchema, ipReservationPatchSchema } from '../../shared/schemas/ip.ts';
import { vlanLabel } from '../../shared/vlan.ts';
import {
  createReservation,
  deleteReservation,
  getReservation,
  reservationWithAddress,
  updateReservation,
  vlanAddressUsage,
} from '../db/ip.ts';
import { pathFor } from '../db/paths.ts';
import { getVlan } from '../db/vlans.ts';
import { conflict, notFound } from '../http/errors.ts';
import { assertFreshBefore, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { AppEnv } from '../app-env.ts';

// The addresses of one subnet:
//   GET    /api/vlans/:id/addresses      what is in use, what is free, what does not fit
//   POST   /api/vlans/:id/reservations   { address, purpose, itemId, mac, notes }
//   PATCH  /api/ip-reservations/:id      any of those fields
//   DELETE /api/ip-reservations/:id
// The address list is derived every time it is asked for: the devices, the
// WAN links, and the gateway are the record, and a reservation is only what
// none of them can say. An address already reserved in that subnet is a 409
// rather than a second row. Every write is a change-history entry on the node
// the VLAN belongs to, since a reservation is part of that VLAN's table.

export const ipRoutes = new Hono<AppEnv>();

/** The VLAN a route is about, or a 404 that names it. */
/**
 * A device a reservation names must stand under the VLAN's own client: an id
 * from another client, or another organization, is answered as if there were no
 * such device, and never written into the row.
 */
async function assertDeviceOfVlan(
  db: D1Database,
  vlan: Vlan,
  itemId: string | null | undefined,
): Promise<void> {
  if (itemId === null || itemId === undefined) {
    return;
  }
  const path = await pathFor(db, 'item', itemId);
  if (path?.[0]?.id !== vlan.clientId) {
    throw notFound('Device');
  }
}

async function vlanOf(db: D1Database, id: string): Promise<Vlan> {
  const vlan = await getVlan(db, id);
  if (vlan === null) {
    throw notFound('VLAN');
  }
  return vlan;
}

/** The node a reservation's history entry belongs to: the VLAN's own node. */
function nodeOf(vlan: Vlan): { type: 'client' | 'property'; id: string } {
  return vlan.propertyId === null
    ? { type: 'client', id: vlan.clientId }
    : { type: 'property', id: vlan.propertyId };
}

ipRoutes.get('/vlans/:id/addresses', async (c) => {
  const vlan = await vlanOf(c.env.DB, z.parse(z.string(), c.req.param('id')));
  return c.json(await vlanAddressUsage(c.env.DB, vlan));
});

ipRoutes.post('/vlans/:id/reservations', async (c) => {
  const { input, id: given } = await parseCreateBody(c, ipReservationInputSchema);
  const vlan = await vlanOf(c.env.DB, z.parse(z.string(), c.req.param('id')));
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getReservation(c.env.DB, at),
    { vlanId: vlan.id },
  );
  if (replay !== null) {
    return c.json({ reservation: replay });
  }
  if ((await reservationWithAddress(c.env.DB, vlan.id, input.address)) !== null) {
    throw conflict(`${input.address} is already reserved on this subnet`);
  }
  await assertDeviceOfVlan(c.env.DB, vlan, input.itemId);
  const reservation = await createReservation(c.env.DB, vlan.id, input, given ?? undefined);
  await logChange(c, {
    ...nodeOf(vlan),
    action: 'reservation_added',
    summary: `${reservation.address} on ${vlanLabel(vlan)}`,
  });
  return c.json({ reservation }, HTTP_STATUS.CREATED);
});

ipRoutes.patch('/ip-reservations/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, ipReservationPatchSchema);
  const existing = await getReservation(c.env.DB, id);
  if (existing === null) {
    throw notFound('Reservation');
  }
  const vlan = await vlanOf(c.env.DB, existing.vlanId);
  await assertDeviceOfVlan(c.env.DB, vlan, patch.itemId);
  if (patch.address !== undefined && patch.address !== existing.address) {
    const holder = await reservationWithAddress(c.env.DB, vlan.id, patch.address);
    if (holder !== null && holder !== id) {
      throw conflict(`${patch.address} is already reserved on this subnet`);
    }
  }
  const reservation = await orStale(
    await updateReservation(c.env.DB, id, patch, ifMatch(c)),
    async () => await getReservation(c.env.DB, id),
  );
  const fields = reservationChanges(existing, patch);
  if (fields.length > 0) {
    await logChange(c, {
      ...nodeOf(vlan),
      action: 'reservation_edited',
      summary: `${reservation.address}: ${changedLabels(fields)}`,
      fields,
    });
  }
  return c.json({ reservation });
});

ipRoutes.delete('/ip-reservations/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  await assertFreshBefore(c, async () => await getReservation(c.env.DB, id));
  const reservation = await deleteReservation(c.env.DB, id);
  if (reservation === null) {
    throw notFound('Reservation');
  }
  const vlan = await vlanOf(c.env.DB, reservation.vlanId);
  await logChange(c, {
    ...nodeOf(vlan),
    action: 'reservation_removed',
    summary: `${reservation.address} on ${vlanLabel(vlan)}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
