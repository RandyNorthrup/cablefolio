// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  KEY_ROTATION_MAX_PASSES,
  KEY_ROTATIONS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { canManageUsers, canRevealSecrets } from '../../shared/roles.ts';
import {
  changedCredentialLabels,
  type Credentials,
  credentialsSchema,
  EMPTY_CREDENTIALS,
  hasAnyCredential,
} from '../../shared/schemas/credentials.ts';
import {
  deleteSealedCredentials,
  getSealedCredentials,
  listSealedCredentials,
  putSealedCredentials,
  replaceSealedCredentials,
} from '../db/credentials.ts';
import { getItem } from '../db/items.ts';
import { finishOrganizationKeyRotation } from '../db/organization-keys.ts';
import { listBinnedSealed, replaceBinnedSealed } from '../db/recycle-bin.ts';
import { AppError, conflict, forbidden, notFound } from '../http/errors.ts';
import { perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { resealAccess } from './access.ts';
import { audit } from './audit.ts';
import { resealBackupDestinations } from './backups.ts';
import { logChange } from './history.ts';
import { resealMfa } from './mfa.ts';
import {
  needsReseal,
  keysOf,
  openOrgSealed,
  type ResealOptions,
  rewrapOrganizationKeys,
  sealOrgValue,
  startOrganizationKeyRotation,
} from './sealed.ts';
import { resealImportProposals, resealVault } from './vault.ts';
import { resealWebhooks } from './webhooks.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// Device credentials, sealed at rest under CREDENTIAL_KEY:
//   GET    /api/items/:id/credentials   reveal (in the history and the audit log)
//   PUT    /api/items/:id/credentials   set or replace; blank everywhere removes
//   DELETE /api/items/:id/credentials   remove
//   POST   /api/credentials/rotate      re-seal every sealed value under the
//                                       current key: device credentials,
//                                       property access codes, second-factor
//                                       secrets, recovery codes, client vault
//                                       entries (the logins clients send
//                                       included), webhook signing secrets,
//                                       and the recycle bin's copies of the
//                                       first three (managers only; see
//                                       the wiki's Runbooks).
//                                       The key is the platform's, one for
//                                       every organization, so the rotation
//                                       re-seals every organization's rows
//                                       and is the operator's to run: the
//                                       default organization's managers
// Every reply that carries a plaintext is the reveal, and only the reveal.
// Without a key the routes answer 503 and the app says so; nothing is
// ever stored in the clear.

export const credentialRoutes = new Hono<AppEnv>();

const FEATURE = 'Device credentials';

/**
 * Open a sealed credential record; a record that is not one is a 503, never a
 * partial. A one-time link to a device's login (worker/routes/secret-links.ts)
 * opens it through this too.
 */
export async function openCredentials(
  db: D1Database,
  keys: CredentialKeys,
  organizationId: string,
  sealed: string,
  itemId: string,
): Promise<Credentials> {
  const text = await openOrgSealed(db, keys, organizationId, sealed, itemId);
  const parsed = z.safeParse(credentialsSchema, JSON.parse(text));
  if (!parsed.success) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.CREDENTIALS_UNAVAILABLE,
      'Stored credentials do not open with the configured key',
    );
  }
  return parsed.data;
}

async function itemOr404(c: Context<AppEnv>): Promise<Item> {
  const item = await getItem(c.env.DB, c.req.param('id') ?? '');
  if (item === null) {
    throw notFound('Device');
  }
  return item;
}

// A reveal is written twice: in the device's change history, where the
// credential exposure report reads it (worker/db/exposure.ts), and in the
// security audit log beside every other reveal of a secret, so that
// log holds them all. Neither carries a value.
credentialRoutes.get('/items/:id/credentials', async (c) => {
  const keys = keysOf(c, FEATURE);
  if (!canRevealSecrets(c.get('user'))) {
    throw forbidden('Only a manager can reveal device credentials');
  }
  const { id, name } = await itemOr404(c);
  const stored = await getSealedCredentials(c.env.DB, id);
  if (stored === null) {
    throw notFound('Credentials');
  }
  const credentials = await openCredentials(
    c.env.DB,
    keys,
    c.get('organizationId'),
    stored.sealed,
    id,
  );
  await logChange(c, {
    action: 'credentials_revealed',
    type: 'item',
    id,
    summary: 'Credentials revealed',
  });
  await audit(c, 'credentials_revealed', { detail: name, subjectId: id });
  return c.json({ credentials });
});

credentialRoutes.put('/items/:id/credentials', async (c) => {
  const keys = keysOf(c, FEATURE);
  const { id } = await itemOr404(c);
  const next = await parseJsonBody(c, credentialsSchema);
  const stored = await getSealedCredentials(c.env.DB, id);
  const organizationId = c.get('organizationId');
  const before =
    stored === null
      ? EMPTY_CREDENTIALS
      : await openCredentials(c.env.DB, keys, organizationId, stored.sealed, id);
  if (!hasAnyCredential(next)) {
    // Clearing every field is the same as removing the record.
    if (stored !== null) {
      await deleteSealedCredentials(c.env.DB, id);
      await logChange(c, {
        action: 'credentials_removed',
        type: 'item',
        id,
        summary: 'Credentials removed',
      });
    }
    return c.json({ stored: false, updatedAt: null });
  }
  const changed = changedCredentialLabels(before, next);
  const row = await putSealedCredentials(
    c.env.DB,
    id,
    await sealOrgValue(c.env.DB, keys, organizationId, JSON.stringify(next), id),
    c.get('user').id,
  );
  if (changed.length > 0) {
    await logChange(c, {
      action: 'credentials_set',
      type: 'item',
      id,
      summary: stored === null ? 'Credentials added' : `Credentials changed: ${changed.join(', ')}`,
    });
  }
  return c.json({ stored: true, updatedAt: row.updatedAt });
});

credentialRoutes.delete('/items/:id/credentials', async (c) => {
  keysOf(c, FEATURE);
  const { id } = await itemOr404(c);
  if (!(await deleteSealedCredentials(c.env.DB, id))) {
    throw notFound('Credentials');
  }
  await logChange(c, {
    action: 'credentials_removed',
    type: 'item',
    id,
    summary: 'Credentials removed',
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

credentialRoutes.post(
  '/credentials/rotate',
  perAccountQuota({
    kind: 'key_rotation',
    max: KEY_ROTATIONS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'key rotations',
  }),
);

/** What re-sealing the recycle bin's copies came to. */
interface BinReseal {
  readonly resealed: number;
  /** Copies that open with neither key, left as they were. */
  readonly unreadable: number;
}

/**
 * Re-seal the recycle bin's copies of deleted credentials, access codes, and
 * vault entries, so a restore after the old key is deleted still opens them.
 * A copy that opens with neither key was sealed under a key an earlier
 * rotation retired before copies were re-sealed: it is left as it was and
 * counted rather than stopping the rotation of everything live, and a restore
 * brings it back as the same 503 any unreadable row answers.
 */
async function resealBinnedCopies(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<BinReseal> {
  let resealed = 0;
  let unreadable = 0;
  for (const copy of await listBinnedSealed(db, options.organizationId)) {
    if (!needsReseal(copy.sealed, options)) {
      continue;
    }
    let text: string;
    try {
      text = await openOrgSealed(db, keys, copy.organizationId, copy.sealed, copy.context);
    } catch (error) {
      if (error instanceof AppError && error.code === API_ERROR.CREDENTIALS_UNAVAILABLE) {
        unreadable += 1;
        continue;
      }
      throw error;
    }
    await replaceBinnedSealed(
      db,
      copy.binId,
      copy.position,
      copy.sealed,
      await sealOrgValue(db, keys, copy.organizationId, text, copy.context),
    );
    resealed += 1;
  }
  return { resealed, unreadable };
}

/** Re-seal every organization-owned secret surface matching `options`. */
async function resealOrganizationSecrets(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions,
): Promise<BinReseal> {
  let resealed = 0;
  for (const row of await listSealedCredentials(db, 'item_credentials', options.organizationId)) {
    if (!needsReseal(row.sealed, options)) {
      continue;
    }
    const credentials = await openCredentials(
      db,
      keys,
      row.organizationId,
      row.sealed,
      row.ownerId,
    );
    await replaceSealedCredentials(
      db,
      row.ownerId,
      row.sealed,
      await sealOrgValue(db, keys, row.organizationId, JSON.stringify(credentials), row.ownerId),
    );
    resealed += 1;
  }
  resealed += await resealAccess(db, keys, options);
  resealed += await resealVault(db, keys, options);
  resealed += await resealImportProposals(db, keys, options);
  resealed += await resealWebhooks(db, keys, options);
  resealed += await resealBackupDestinations(db, keys, options);
  const binned = await resealBinnedCopies(db, keys, options);
  return { resealed: resealed + binned.resealed, unreadable: binned.unreadable };
}

/**
 * Rotate one organization's data encryption key: installs a fresh wrapped DEK
 * while keeping the prior one in `previous_key_sealed`, re-seals all of that
 * organization's live and binned secrets (leaving every other organization
 * untouched), then drops `previous_key_sealed`. Safe to retry after a
 * mid-rotation failure.
 *
 * It goes over them again until a pass finds nothing left under an older key:
 * somebody saving a secret as the rotation began may have sealed it under the
 * key that is about to go. If something is still left after
 * `KEY_ROTATION_MAX_PASSES`, both keys stay and the caller is told to rotate
 * again, which picks up from there.
 */
export async function rotateOrganizationKey(
  db: D1Database,
  keys: CredentialKeys,
  organizationId: string,
): Promise<{
  readonly version: number;
  readonly rotatedAt: string;
  readonly resealed: number;
  readonly unreadable: number;
}> {
  const started = await startOrganizationKeyRotation(db, keys, organizationId);
  const options = { organizationId, version: started.version };
  let resealed = 0;
  for (let passes = 0; passes < KEY_ROTATION_MAX_PASSES; passes += 1) {
    const pass = await resealOrganizationSecrets(db, keys, options);
    if (pass.resealed === 0) {
      await finishOrganizationKeyRotation(db, organizationId, started.version);
      return {
        version: started.version,
        rotatedAt: started.rotatedAt,
        resealed,
        unreadable: pass.unreadable,
      };
    }
    resealed += pass.resealed;
  }
  throw conflict(
    'Stored logins kept changing while the key was rotated. They all still open. Rotate again to finish.',
  );
}

credentialRoutes.post('/credentials/rotate', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin can rotate the credential key');
  }
  if (c.get('organizationId') !== DEFAULT_ORGANIZATION_ID) {
    throw forbidden('The credential key is the platform’s; its operator rotates it');
  }
  const keys = keysOf(c, FEATURE);
  let resealed = await rewrapOrganizationKeys(c.env.DB, keys);
  resealed += await resealMfa(c.env.DB, keys);
  const legacy = await resealOrganizationSecrets(c.env.DB, keys, { legacyOnly: true });
  resealed += legacy.resealed;
  const left =
    legacy.unreadable === 0
      ? ''
      : `; ${String(legacy.unreadable)} in the recycle bin open with neither key, left as they were`;
  await audit(c, 'credential_key_rotated', { detail: `re-sealed ${String(resealed)}${left}` });
  return c.json({ resealed, unreadable: legacy.unreadable });
});
