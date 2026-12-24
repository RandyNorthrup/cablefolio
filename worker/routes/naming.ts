// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { namingSchemeInputSchema } from '../../shared/naming.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { getNamingScheme, setNamingScheme } from '../db/naming-schemes.ts';
import { forbidden } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';

export const namingRoutes = new Hono<AppEnv>();

namingRoutes.get('/naming', async (c) =>
  c.json(await getNamingScheme(c.env.DB, c.get('organizationId'))),
);

namingRoutes.put('/naming', async (c) => {
  if (!canManageUsers(c.get('user').role) || c.get('user').clientScope !== null) {
    throw forbidden(
      'Only the owner, or an admin not limited to one client, can change the naming scheme',
    );
  }
  const input = await parseJsonBody(c, namingSchemeInputSchema);
  const scheme = await setNamingScheme(c.env.DB, c.get('organizationId'), input);
  await audit(c, 'naming_updated');
  return c.json(scheme);
});
