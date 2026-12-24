// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { canRevealSecrets } from '../../shared/roles.ts';
import {
  changedAccessLabels,
  EMPTY_ACCESS,
  hasAnyAccess,
  type PropertyAccess,
  propertyAccessSchema,
} from '../../shared/schemas/property-access.ts';
import {
  deleteSealedCredentials,
  getSealedCredentials,
  listSealedCredentials,
  putSealedCredentials,
  replaceSealedCredentials,
} from '../db/credentials.ts';
import { getProperty } from '../db/properties.ts';
import { AppError, forbidden, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange } from './history.ts';
import { needsReseal, keysOf, openOrgSealed, type ResealOptions, sealOrgValue } from './sealed.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// A property's access codes (alarm, gate, lockbox, a note), sealed at rest
// under CREDENTIAL_KEY exactly like device credentials:
//   GET    /api/properties/:id/access   reveal (in the history and the audit log)
//   PUT    /api/properties/:id/access   set or replace; blank everywhere removes
//   DELETE /api/properties/:id/access   remove
// Every reply that carries a code is the reveal, and only the reveal: the
// property, the tree, search, the export, the report, and the history
// never do. Without a key the routes answer 503, like the device routes.

export const accessRoutes = new Hono<AppEnv>();

const FEATURE = 'Property access codes';
const TABLE = 'property_access';

/** Open a sealed access record; a record that is not one is a 503, never a partial. */
async function open(
  db: D1Database,
  keys: CredentialKeys,
  organizationId: string,
  sealed: string,
  propertyId: string,
): Promise<PropertyAccess> {
  const text = await openOrgSealed(db, keys, organizationId, sealed, propertyId);
  const parsed = z.safeParse(propertyAccessSchema, JSON.parse(text));
  if (!parsed.success) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.CREDENTIALS_UNAVAILABLE,
      'Stored access codes do not open with the configured key',
    );
  }
  return parsed.data;
}

async function propertyOr404(c: Context<AppEnv>): Promise<Property> {
  const property = await getProperty(c.env.DB, c.req.param('id') ?? '');
  if (property === null) {
    throw notFound('Property');
  }
  return property;
}

async function logRemoved(c: Context<AppEnv>, id: string): Promise<void> {
  await logChange(c, {
    action: 'access_removed',
    type: 'property',
    id,
    summary: 'Access codes removed',
  });
}

accessRoutes.get('/properties/:id/access', async (c) => {
  const keys = keysOf(c, FEATURE);
  if (!canRevealSecrets(c.get('user'))) {
    throw forbidden('Only a manager can reveal access codes');
  }
  const { id, name } = await propertyOr404(c);
  const stored = await getSealedCredentials(c.env.DB, id, TABLE);
  if (stored === null) {
    throw notFound('Access codes');
  }
  const access = await open(c.env.DB, keys, c.get('organizationId'), stored.sealed, id);
  // In the property's history for the exposure report, and in the security
  // audit log beside every other reveal; neither carries a code.
  await logChange(c, {
    action: 'access_revealed',
    type: 'property',
    id,
    summary: 'Access codes revealed',
  });
  await audit(c, 'access_revealed', { detail: name, subjectId: id });
  return c.json({ access });
});

accessRoutes.put('/properties/:id/access', async (c) => {
  const keys = keysOf(c, FEATURE);
  const { id } = await propertyOr404(c);
  const next = await parseJsonBody(c, propertyAccessSchema);
  const stored = await getSealedCredentials(c.env.DB, id, TABLE);
  const organizationId = c.get('organizationId');
  const before =
    stored === null ? EMPTY_ACCESS : await open(c.env.DB, keys, organizationId, stored.sealed, id);
  if (!hasAnyAccess(next)) {
    // Clearing every field is the same as removing the record.
    if (stored !== null) {
      await deleteSealedCredentials(c.env.DB, id, TABLE);
      await logRemoved(c, id);
    }
    return c.json({ stored: false, updatedAt: null });
  }
  const changed = changedAccessLabels(before, next);
  const row = await putSealedCredentials(
    c.env.DB,
    id,
    await sealOrgValue(c.env.DB, keys, organizationId, JSON.stringify(next), id),
    c.get('user').id,
    TABLE,
  );
  if (changed.length > 0) {
    await logChange(c, {
      action: 'access_set',
      type: 'property',
      id,
      summary:
        stored === null ? 'Access codes added' : `Access codes changed: ${changed.join(', ')}`,
    });
  }
  return c.json({ stored: true, updatedAt: row.updatedAt });
});

accessRoutes.delete('/properties/:id/access', async (c) => {
  keysOf(c, FEATURE);
  const { id } = await propertyOr404(c);
  if (!(await deleteSealedCredentials(c.env.DB, id, TABLE))) {
    throw notFound('Access codes');
  }
  await logRemoved(c, id);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** Re-seal property access codes under their organization's current key; how many rows that was. */
export async function resealAccess(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<number> {
  let resealed = 0;
  for (const row of await listSealedCredentials(db, TABLE, options.organizationId)) {
    if (!needsReseal(row.sealed, options)) {
      continue;
    }
    const access = await open(db, keys, row.organizationId, row.sealed, row.ownerId);
    await replaceSealedCredentials(
      db,
      row.ownerId,
      row.sealed,
      await sealOrgValue(db, keys, row.organizationId, JSON.stringify(access), row.ownerId),
      TABLE,
    );
    resealed += 1;
  }
  return resealed;
}
