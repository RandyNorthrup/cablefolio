// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { customTypeInputSchema, customTypePatchSchema } from '../../shared/schemas/custom-type.ts';
import {
  createCustomType,
  customTypeNameTaken,
  getCustomType,
  listCustomTypes,
  organizationOfCustomType,
  updateCustomType,
} from '../db/custom-types.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import { ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const customTypeRoutes = new Hono<AppEnv>();

/** The types are the organization's own list, so an account limited to one client only reads them. */
function requireManager(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (!canManageUsers(user.role) || user.clientScope !== null) {
    throw forbidden(
      'Only the owner, or an admin not limited to one client, manages custom asset types',
    );
  }
}

customTypeRoutes.get('/custom-types', async (c) =>
  c.json({ types: await listCustomTypes(c.env.DB, c.get('organizationId')) }),
);
customTypeRoutes.post('/custom-types', async (c) => {
  requireManager(c);
  const { input, id } = await parseCreateBody(c, customTypeInputSchema);
  // Definitions are the organization's schema library, with no node parent: a
  // replay is of one of its own, and an id another organization's type holds is
  // taken, never answered with that type.
  const organizationId = c.get('organizationId');
  const replay = await replayedCreate(
    id,
    input,
    async (at) => await getCustomType(c.env.DB, organizationId, at),
    { organizationId },
  );
  if (replay !== null) return c.json({ customType: replay });
  if (id !== null && (await organizationOfCustomType(c.env.DB, id)) !== null)
    throw conflict('That id already belongs to something else');
  if (await customTypeNameTaken(c.env.DB, organizationId, input.name, null))
    throw conflict('A custom asset type already has that name');
  const customType = await createCustomType(c.env.DB, organizationId, input, id ?? undefined);
  await audit(c, 'custom_type_created', { detail: customType.name });
  return c.json({ customType }, HTTP_STATUS.CREATED);
});
customTypeRoutes.patch('/custom-types/:id', async (c) => {
  requireManager(c);
  const id = c.req.param('id');
  const input = await parseJsonBody(c, customTypePatchSchema);
  const organizationId = c.get('organizationId');
  if ((await getCustomType(c.env.DB, organizationId, id)) === null)
    throw notFound('Custom asset type');
  if (
    input.name !== undefined &&
    (await customTypeNameTaken(c.env.DB, organizationId, input.name, id))
  )
    throw conflict('A custom asset type already has that name');
  const customType = await orStale(
    await updateCustomType(c.env.DB, organizationId, id, input, ifMatch(c)),
    async () => await getCustomType(c.env.DB, organizationId, id),
  );
  await audit(c, 'custom_type_edited', { detail: customType.name });
  return c.json({ customType });
});
