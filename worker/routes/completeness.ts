// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { propertyCompleteness } from '../db/completeness.ts';
import { getProperty } from '../db/properties.ts';
import { clientTree } from '../db/tree.ts';
import { notFound } from '../http/errors.ts';
import type { Completeness } from '../../shared/completeness.ts';
import type { AppEnv } from '../app-env.ts';

// How completely a property is documented:
//   GET /api/properties/:id/completeness   { completeness: { percent, checks } }
// A read of one property's subtree, so the per-client scope middleware already
// guards it; the portal's allowlist leaves it out, since the score is the
// team's own measure of its work, not something the client is shown.

export const completenessRoutes = new Hono<AppEnv>();

completenessRoutes.get('/properties/:id/completeness', async (c) => {
  const property = await getProperty(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (property === null) {
    throw notFound('Property');
  }
  const tree = await clientTree(c.env.DB, property.clientId);
  const branch = tree?.properties.find((entry) => entry.property.id === property.id);
  if (branch === undefined) {
    throw notFound('Property');
  }
  const completeness: Completeness = await propertyCompleteness(c.env.DB, property, branch.rooms);
  return c.json({ completeness });
});
