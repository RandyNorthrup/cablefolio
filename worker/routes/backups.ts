// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_ERROR, BACKUP_RUNS_LISTED, HTTP_STATUS } from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type BackupDestinationPatch,
  backupDestinationInputSchema,
  backupDestinationPatchSchema,
  endpointOrigin,
  normalisedPrefix,
} from '../../shared/schemas/backup.ts';
import {
  backupPassphraseContext,
  backupSecretContext,
  runBackup,
  testDestination,
} from '../backup/run.ts';
import {
  createDestination,
  deleteDestination,
  type DestinationChange,
  type DestinationRecord,
  getDestination,
  latestRuns,
  listAllDestinations,
  listDestinations,
  listRuns,
  resealDestination,
  toDestination,
  updateDestination,
} from '../db/backups.ts';
import { newId } from '../db/ids.ts';
import { AppError, conflict, forbidden, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit, fieldsInWords } from './audit.ts';
import { needsReseal, keysOf, openOrgSealed, type ResealOptions, sealOrgValue } from './sealed.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// Backup destinations, for managers with no client scope:
//   GET    /api/backups              every destination with its newest run, and whether keys and mail are set
//   POST   /api/backups              add one; the secret and the passphrase are sealed and never sent back
//   PATCH  /api/backups/:id          change any field; a secret or passphrase only to replace it
//   DELETE /api/backups/:id          remove it and its history (the archives in the bucket stay)
//   POST   /api/backups/:id/test     write and delete a probe object
//   POST   /api/backups/:id/run      back up now, and answer the finished run
//   GET    /api/backups/:id/runs     the newest runs, newest first
// A backup is a copy of the organization's whole estate, so these are the
// export's people (the owner and admins) and, like the export, an account
// limited to one client is refused: a destination carries every client. A
// destination is one organization's (0125): every route here finds, lists,
// changes, tests, and runs the session's organization's destinations alone, and
// another organization's answers the 404 a missing one does (the tenant guard
// places `/api/backups/:id` by its organization first, worker/db/ownership.ts).
// No API token reaches them (worker/http/middleware.ts), as no token reaches a
// route that holds a secret. Without CREDENTIAL_KEY the writes answer 503.
// Backups are on every paid plan: on a plan without `scheduled_backups` the
// plan guard answers adding, changing, testing, and running a destination 402
// (worker/http/plan.ts), while listing, the history, and removing stay open so
// an organization that moved down sees and removes what it set up.

export const backupRoutes = new Hono<AppEnv>();

const FEATURE = 'Backups';

function manager(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (!canManageUsers(user.role) || user.clientScope !== null) {
    throw forbidden('Only an admin or the owner with every client manages backups');
  }
}

async function destinationOr404(c: Context<AppEnv>): Promise<DestinationRecord> {
  const found = await getDestination(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (found === null) {
    throw notFound('Backup destination');
  }
  return found;
}

/**
 * A destination's name is unique in its organization whatever its case; the
 * index is the backstop, this is the message.
 */
async function assertNameFree(
  c: Context<AppEnv>,
  name: string,
  except: string | null,
): Promise<void> {
  const destinations = await listDestinations(c.env.DB, c.get('organizationId'));
  const clash = destinations.find(
    (destination) =>
      destination.name.toLowerCase() === name.toLowerCase() && destination.id !== except,
  );
  if (clash !== undefined) {
    throw conflict(`A backup destination is already called ${clash.name}`);
  }
}

/**
 * Re-seal backup destinations' secrets and passphrases under their
 * organization's current key; how many values that was.
 */
export async function resealBackupDestinations(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<number> {
  const list =
    options.organizationId === undefined
      ? await listAllDestinations(db)
      : await listDestinations(db, options.organizationId);
  let resealed = 0;
  for (const destination of list) {
    const doSecret = needsReseal(destination.secretSealed, options);
    const doPassphrase = needsReseal(destination.passphraseSealed, options);
    if (!doSecret && !doPassphrase) {
      continue;
    }
    const secretContext = backupSecretContext(destination.id);
    const passphraseContext = backupPassphraseContext(destination.id);
    const nextSecret = doSecret
      ? await sealOrgValue(
          db,
          keys,
          destination.organizationId,
          await openOrgSealed(
            db,
            keys,
            destination.organizationId,
            destination.secretSealed,
            secretContext,
          ),
          secretContext,
        )
      : destination.secretSealed;
    const nextPassphrase = doPassphrase
      ? await sealOrgValue(
          db,
          keys,
          destination.organizationId,
          await openOrgSealed(
            db,
            keys,
            destination.organizationId,
            destination.passphraseSealed,
            passphraseContext,
          ),
          passphraseContext,
        )
      : destination.passphraseSealed;
    await resealDestination(db, destination, nextSecret, nextPassphrase);
    resealed += (doSecret ? 1 : 0) + (doPassphrase ? 1 : 0);
  }
  return resealed;
}

/** The fields a patch names, for the audit line; never a value. */
function changedFields(patch: BackupDestinationPatch): string {
  return fieldsInWords(
    Object.keys(patch).map((field) => (field === 'secretAccessKey' ? 'secret' : field)),
  );
}

/** The request's own origin, kept so a failure mail can link back to the page. */
function originOf(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

backupRoutes.get('/backups', async (c) => {
  manager(c);
  const organizationId = c.get('organizationId');
  const [destinations, runs] = await Promise.all([
    listDestinations(c.env.DB, organizationId),
    latestRuns(c.env.DB, organizationId),
  ]);
  const config = c.get('config');
  return c.json({
    destinations: destinations.map((destination) =>
      toDestination(destination, runs.get(destination.id) ?? null),
    ),
    credentials: config.credentialKeys !== null,
    mail: config.mail !== null,
  });
});

backupRoutes.post('/backups', async (c) => {
  manager(c);
  const keys = keysOf(c, FEATURE);
  const input = await parseJsonBody(c, backupDestinationInputSchema);
  await assertNameFree(c, input.name, null);
  const actor = c.get('user');
  const id = newId();
  const organizationId = c.get('organizationId');
  const destination = await createDestination(c.env.DB, organizationId, {
    id,
    name: input.name,
    provider: input.provider,
    endpoint: endpointOrigin(input.endpoint),
    region: input.region,
    bucket: input.bucket,
    prefix: normalisedPrefix(input.prefix),
    accessKeyId: input.accessKeyId,
    secretSealed: await sealOrgValue(
      c.env.DB,
      keys,
      organizationId,
      input.secretAccessKey,
      backupSecretContext(id),
    ),
    passphraseSealed: await sealOrgValue(
      c.env.DB,
      keys,
      organizationId,
      input.passphrase,
      backupPassphraseContext(id),
    ),
    keep: input.keep,
    hourUtc: input.hourUtc,
    enabled: input.enabled,
    origin: originOf(c),
    createdBy: actor.id,
    createdByUsername: actor.username,
  });
  await audit(c, 'backup_destination_added', {
    detail: `${destination.name}: ${destination.bucket} at ${new URL(destination.endpoint).host}`,
  });
  return c.json({ destination: toDestination(destination, null) }, HTTP_STATUS.CREATED);
});

backupRoutes.patch('/backups/:id', async (c) => {
  manager(c);
  const keys = keysOf(c, FEATURE);
  const found = await destinationOr404(c);
  const patch = await parseJsonBody(c, backupDestinationPatchSchema);
  if (patch.name !== undefined) {
    await assertNameFree(c, patch.name, found.id);
  }
  const { secretAccessKey, passphrase, endpoint, prefix, ...plain } = patch;
  const organizationId = c.get('organizationId');
  const change: DestinationChange = {
    ...plain,
    ...(endpoint === undefined ? {} : { endpoint: endpointOrigin(endpoint) }),
    ...(prefix === undefined ? {} : { prefix: normalisedPrefix(prefix) }),
    ...(secretAccessKey === undefined
      ? {}
      : {
          secretSealed: await sealOrgValue(
            c.env.DB,
            keys,
            organizationId,
            secretAccessKey,
            backupSecretContext(found.id),
          ),
        }),
    ...(passphrase === undefined
      ? {}
      : {
          passphraseSealed: await sealOrgValue(
            c.env.DB,
            keys,
            organizationId,
            passphrase,
            backupPassphraseContext(found.id),
          ),
        }),
    origin: originOf(c),
  };
  const updated = await updateDestination(c.env.DB, organizationId, found.id, change);
  if (updated === null) {
    throw notFound('Backup destination');
  }
  await audit(c, 'backup_destination_changed', {
    detail: `${updated.name}: ${changedFields(patch)}`,
  });
  const runs = await latestRuns(c.env.DB, c.get('organizationId'));
  return c.json({ destination: toDestination(updated, runs.get(updated.id) ?? null) });
});

backupRoutes.delete('/backups/:id', async (c) => {
  manager(c);
  const found = await destinationOr404(c);
  await deleteDestination(c.env.DB, c.get('organizationId'), found.id);
  await audit(c, 'backup_destination_removed', {
    detail: `${found.name}: the archives already in ${found.bucket} were left there`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** The Worker's dependencies for a backup, from the request. */
function deps(c: Context<AppEnv>) {
  return {
    db: c.env.DB,
    bucket: c.env.PHOTOS,
    config: c.get('config'),
    fetcher: async (request: Request) => await fetch(request),
  };
}

backupRoutes.post('/backups/:id/test', async (c) => {
  manager(c);
  keysOf(c, FEATURE);
  const found = await destinationOr404(c);
  try {
    const result = await testDestination(deps(c), found);
    await audit(c, 'backup_destination_tested', { detail: `${found.name}: ${result.message}` });
    return c.json(result);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    await audit(c, 'backup_destination_tested', { detail: `${found.name}: failed: ${message}` });
    throw new AppError(
      HTTP_STATUS.BAD_GATEWAY,
      API_ERROR.UPSTREAM,
      `The test did not pass. ${message}`,
    );
  }
});

backupRoutes.post('/backups/:id/run', async (c) => {
  manager(c);
  keysOf(c, FEATURE);
  const found = await destinationOr404(c);
  const user = c.get('user');
  const run = await runBackup(deps(c), found, 'manual', { id: user.id, username: user.username });
  await audit(c, run.outcome === 'succeeded' ? 'backup_succeeded' : 'backup_failed', {
    detail: `${found.name}: ${run.message}`,
  });
  return c.json({ run });
});

backupRoutes.get('/backups/:id/runs', async (c) => {
  manager(c);
  const found = await destinationOr404(c);
  return c.json({ runs: await listRuns(c.env.DB, found.id, BACKUP_RUNS_LISTED) });
});
