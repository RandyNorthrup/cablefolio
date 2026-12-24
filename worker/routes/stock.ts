// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type StockPlace,
  stockMoveSchema,
  stockMoveSummary,
  stockPlaceInputSchema,
  stockPlacePatchSchema,
} from '../../shared/schemas/stock-place.ts';
import { getItem, setItemStockPlace } from '../db/items.ts';
import { scopedPrepare } from '../db/scope.ts';
import {
  createStockPlace,
  deleteStockPlace,
  getStockPlace,
  listItemsInStock,
  listStockPlaces,
  stockPlaceIdTaken,
  updateStockPlace,
} from '../db/stock-places.ts';
import { estateScope } from '../http/client-scope.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Stock and movement:
//   GET    /api/stock-places      the account's places, and every device in one
//   POST   /api/stock-places      { name, kind, notes }            (a manager)
//   PATCH  /api/stock-places/:id  any of those fields              (a manager)
//   DELETE /api/stock-places/:id  the devices in it come out of stock
//   POST   /api/items/:id/stock   { stockPlaceId } — null takes it out of stock
//
// A place belongs to the account and to no client, so the writes are refused
// to an account limited to one client by worker/http/client-scope.ts before
// they arrive here, and the reads answer every account alike: a limited
// account needs the name of the place one of its own devices is sitting in.
// The list of devices is read behind that account's scope, so it sees its own
// client's and no other's.
//
// A movement is a change-history row on the device (`stock_moved`), so the
// movement log per device is the history the device already has rather than a
// second log; the places' own comings and goings are audit events, the way a
// device preset's are, since a place is not a node of the map.

export const stockRoutes = new Hono<AppEnv>();

/** Only a manager keeps the list of places; everyone reads it. */
function requireManager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can change the stock places');
  }
}

/** The place behind `:id`, or a 404. */
async function placeOr404(c: Context<AppEnv>): Promise<StockPlace> {
  const place = await getStockPlace(
    c.env.DB,
    c.get('organizationId'),
    z.parse(z.string(), c.req.param('id')),
  );
  if (place === null) {
    throw notFound('Stock place');
  }
  return place;
}

stockRoutes.get('/stock-places', async (c) => {
  const places = await listStockPlaces(c.env.DB, c.get('organizationId'));
  const prepare = scopedPrepare(c.env.DB, estateScope(c));
  return c.json({ places, items: await listItemsInStock(prepare) });
});

stockRoutes.post('/stock-places', async (c) => {
  requireManager(c);
  const { input, id } = await parseCreateBody(c, stockPlaceInputSchema);
  // A place hangs off the organization itself, so there is no parent to match
  // on; a replay is of one of its own, and an id another organization's place
  // holds is taken, never answered with that place.
  const organizationId = c.get('organizationId');
  const replay = await replayedCreate(
    id,
    input,
    async (at) => await getStockPlace(c.env.DB, organizationId, at),
    {},
  );
  if (replay !== null) {
    return c.json({ place: replay });
  }
  if (id !== null && (await stockPlaceIdTaken(c.env.DB, id))) {
    throw conflict('That id already belongs to something else');
  }
  const places = await listStockPlaces(c.env.DB, organizationId);
  if (places.some((place) => place.name.toLowerCase() === input.name.toLowerCase())) {
    throw conflict('A stock place already has that name');
  }
  const place = await createStockPlace(c.env.DB, organizationId, input, id ?? undefined);
  await audit(c, 'stock_place_created', { detail: place.name });
  return c.json({ place }, HTTP_STATUS.CREATED);
});

stockRoutes.patch('/stock-places/:id', async (c) => {
  requireManager(c);
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, stockPlacePatchSchema);
  await placeOr404(c);
  const organizationId = c.get('organizationId');
  const places = await listStockPlaces(c.env.DB, organizationId);
  if (
    patch.name !== undefined &&
    places.some(
      (place) => place.id !== id && place.name.toLowerCase() === patch.name?.toLowerCase(),
    )
  ) {
    throw conflict('A stock place already has that name');
  }
  const place = await orStale(
    await updateStockPlace(c.env.DB, organizationId, id, patch, ifMatch(c)),
    async () => await getStockPlace(c.env.DB, organizationId, id),
  );
  await audit(c, 'stock_place_edited', { detail: place.name });
  return c.json({ place });
});

stockRoutes.delete('/stock-places/:id', async (c) => {
  requireManager(c);
  const id = z.parse(z.string(), c.req.param('id'));
  await placeOr404(c);
  const organizationId = c.get('organizationId');
  await assertFreshBefore(c, async () => await getStockPlace(c.env.DB, organizationId, id));
  // The devices that were in it come out of stock rather than going with it:
  // the reference is ON DELETE SET NULL (migration 0085).
  const place = await deleteStockPlace(c.env.DB, organizationId, id);
  if (place === null) {
    throw notFound('Stock place');
  }
  await audit(c, 'stock_place_removed', { detail: place.name });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

stockRoutes.post('/items/:id/stock', async (c) => {
  const { stockPlaceId } = await parseJsonBody(c, stockMoveSchema);
  const id = z.parse(z.string(), c.req.param('id'));
  const existing = await getItem(c.env.DB, id);
  if (existing === null) {
    throw notFound('Device');
  }
  // The place is one of the organization's: another organization's is as absent
  // as one that is not there (0107 refuses it at the database too).
  const organizationId = c.get('organizationId');
  const to =
    stockPlaceId === null ? null : await getStockPlace(c.env.DB, organizationId, stockPlaceId);
  if (stockPlaceId !== null && to === null) {
    throw notFound('Stock place');
  }
  const from =
    existing.stockPlaceId === null
      ? null
      : await getStockPlace(c.env.DB, organizationId, existing.stockPlaceId);
  const item = await orStale(
    await setItemStockPlace(c.env.DB, id, stockPlaceId, ifMatch(c)),
    async () => await getItem(c.env.DB, id),
  );
  // A move that did not move it records nothing, the way an edit that
  // changed nothing does.
  if (existing.stockPlaceId !== stockPlaceId) {
    await logChange(c, {
      action: 'stock_moved',
      type: 'item',
      id,
      summary: stockMoveSummary(from?.name ?? '', to?.name ?? ''),
    });
  }
  setEtag(c, item.updatedAt);
  return c.json({ item });
});
