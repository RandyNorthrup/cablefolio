// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  API_ERROR,
  CREDENTIALS_HIDE_AFTER_MS,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
} from '../../shared/constants.ts';
import { canRevealSecrets } from '../../shared/roles.ts';
import {
  changedVaultLabels,
  splitVaultInput,
  type VaultEntry,
  vaultEntryInputSchema,
  type VaultList,
  type VaultReveal,
  type VaultSecret,
  vaultSecretSchema,
  type VaultTotp,
  vaultEntryName,
} from '../../shared/schemas/vault.ts';
import { TOTP_PERIOD_SECONDS } from '../auth/totp-constants.ts';
import { totpCode } from '../auth/totp.ts';
import { base32Decode, Base32DecodeError } from '../crypto/base32.ts';
import { getClient } from '../db/clients.ts';
import { newId } from '../db/ids.ts';
import { listSealedProposals, replaceSealedProposal } from '../db/imports.ts';
import { nowSeconds } from '../db/time.ts';
import {
  createVaultEntry,
  deleteVaultEntry,
  getVaultEntry,
  listVaultEntries,
  listVaultSealed,
  replaceVaultSealed,
  updateVaultEntry,
  type VaultRecord,
} from '../db/vault.ts';
import { AppError, conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange } from './history.ts';
import { needsReseal, keysOf, openOrgSealed, type ResealOptions, sealOrgValue } from './sealed.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// The client credential vault, sealed at rest under CREDENTIAL_KEY exactly like
// device credentials and property access codes:
//   GET    /api/clients/:id/vault   list entries (metadata only, no secrets)
//   POST   /api/clients/:id/vault   add an entry
//   GET    /api/vault/:id/reveal    reveal (managers only; writes a
//                                   `vault_revealed` audit row; returns the
//                                   plaintext and a live one-time code)
//   PUT    /api/vault/:id           replace an entry
//   DELETE /api/vault/:id           remove an entry
// The reveal is the only reply that carries the sealed value's plaintext or a
// code; the list, the client read, search, export, the report, and the history
// never do. Without the key the sealing routes answer 503, exactly like the
// device-credential routes. A per-client-scoped account reaches only its own
// client's entries; anything else is a 404.

export const vaultRoutes = new Hono<AppEnv>();

const FEATURE = 'The client vault';

/** How many rotating codes to hand back so the reveal can tick through its life on screen. */
function totpCodeCount(): number {
  const windowSeconds = Math.ceil(CREDENTIALS_HIDE_AFTER_MS / MILLISECONDS_PER_SECOND);
  // The current period may already be part spent, so one extra covers the tail.
  return Math.ceil(windowSeconds / TOTP_PERIOD_SECONDS) + 1;
}

/** The metadata view of a record; never carries the sealed value. */
function entryView(record: VaultRecord): VaultEntry {
  return {
    id: record.id,
    clientId: record.clientId,
    label: record.label,
    category: record.category,
    username: record.username,
    updatedAt: record.updatedAt,
    review: record.review,
    importBatchId: record.importBatchId,
  };
}

/**
 * The client a `/clients/:id/…` route names must exist; else the same 404 as
 * a missing row. The per-client scope (a foreign client's vault or imports
 * are a 404 too) is the middleware's, which places `/api/vault/:id` by the
 * entry's client (worker/db/ownership.ts). The imports routes use it too.
 */
export async function clientOr404(c: Context<AppEnv>): Promise<string> {
  const id = c.req.param('id') ?? '';
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return id;
}

/** Load an entry by id; the scope middleware has already answered 404 for another client's. */
async function entryOr404(c: Context<AppEnv>): Promise<VaultRecord> {
  const record = await getVaultEntry(c.env.DB, c.req.param('id') ?? '');
  if (record === null) {
    throw notFound('Vault entry');
  }
  return record;
}

/**
 * Open a sealed entry into its plaintext; a value that does not open is a 503,
 * never a partial. A one-time link (worker/routes/secret-links.ts) opens its
 * entry through this too.
 */
export async function openVaultSecret(
  db: D1Database,
  keys: CredentialKeys,
  organizationId: string,
  sealed: string,
  id: string,
): Promise<VaultSecret> {
  const text = await openOrgSealed(db, keys, organizationId, sealed, id);
  const parsed = z.safeParse(vaultSecretSchema, JSON.parse(text));
  if (!parsed.success) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.CREDENTIALS_UNAVAILABLE,
      'Stored vault entry does not open with the configured key',
    );
  }
  return parsed.data;
}

/** Refuse a seed that is not base32 before it reaches the decoder or the store. */
export function assertSeedDecodes(seed: string): void {
  if (seed.trim() === '') {
    return;
  }
  try {
    base32Decode(seed);
  } catch (error) {
    if (error instanceof Base32DecodeError) {
      throw invalid('The one-time-code seed is not valid base32');
    }
    throw error;
  }
}

/** The rotating-code block for a reveal, or null when the entry has no seed. */
async function totpBlock(seed: string): Promise<VaultTotp | null> {
  if (seed.trim() === '') {
    return null;
  }
  let bytes: Uint8Array;
  try {
    bytes = base32Decode(seed);
  } catch (error) {
    // A stored seed is validated on write, so this is defensive: a value that
    // cannot make a code yields none rather than failing the whole reveal.
    if (error instanceof Base32DecodeError) {
      return null;
    }
    throw error;
  }
  if (bytes.length === 0) {
    return null;
  }
  const now = nowSeconds();
  const step = Math.floor(now / TOTP_PERIOD_SECONDS);
  const codes: VaultTotp['codes'] = [];
  for (let offset = 0; offset < totpCodeCount(); offset += 1) {
    const expiresAt = new Date(
      (step + offset + 1) * TOTP_PERIOD_SECONDS * MILLISECONDS_PER_SECOND,
    ).toISOString();
    codes.push({ code: await totpCode(bytes, now, offset), expiresAt });
  }
  return { periodSeconds: TOTP_PERIOD_SECONDS, codes };
}

vaultRoutes.get('/clients/:id/vault', async (c) => {
  const clientId = await clientOr404(c);
  const body: VaultList = { entries: await listVaultEntries(c.env.DB, clientId) };
  return c.json(body);
});

vaultRoutes.post('/clients/:id/vault', async (c) => {
  const keys = keysOf(c, FEATURE);
  const clientId = await clientOr404(c);
  const input = await parseJsonBody(c, vaultEntryInputSchema);
  assertSeedDecodes(input.totpSeed);
  const { meta, secret } = splitVaultInput(input);
  const id = newId();
  const sealed = await sealOrgValue(
    c.env.DB,
    keys,
    c.get('organizationId'),
    JSON.stringify(secret),
    id,
  );
  const entry = await createVaultEntry(c.env.DB, id, clientId, meta, sealed, c.get('user').id);
  await logChange(c, {
    action: 'vault_set',
    type: 'client',
    id: clientId,
    summary: `Vault entry added: ${vaultEntryName(meta)}`,
  });
  return c.json({ entry }, HTTP_STATUS.CREATED);
});

vaultRoutes.get('/vault/:id/reveal', async (c) => {
  const keys = keysOf(c, FEATURE);
  if (!canRevealSecrets(c.get('user'))) {
    throw forbidden('Only a manager can reveal a vault entry');
  }
  const record = await entryOr404(c);
  const secret = await openVaultSecret(
    c.env.DB,
    keys,
    c.get('organizationId'),
    record.sealed,
    record.id,
  );
  const totp = await totpBlock(secret.totpSeed);
  // The entry's id goes with the reveal, so the exposure report knows exactly
  // which entry this account opened.
  await audit(c, 'vault_revealed', { detail: vaultEntryName(record), subjectId: record.id });
  const body: VaultReveal = { entry: entryView(record), secret, totp };
  return c.json(body);
});

vaultRoutes.put('/vault/:id', async (c) => {
  const keys = keysOf(c, FEATURE);
  const record = await entryOr404(c);
  const input = await parseJsonBody(c, vaultEntryInputSchema);
  assertSeedDecodes(input.totpSeed);
  const organizationId = c.get('organizationId');
  const before = await openVaultSecret(c.env.DB, keys, organizationId, record.sealed, record.id);
  const { meta, secret } = splitVaultInput(input);
  const sealed = await sealOrgValue(
    c.env.DB,
    keys,
    organizationId,
    JSON.stringify(secret),
    record.id,
  );
  const updatedAt = await updateVaultEntry(c.env.DB, record.id, meta, sealed, c.get('user').id);
  if (updatedAt === null) {
    throw notFound('Vault entry');
  }
  const changed = changedVaultLabels(
    { label: record.label, category: record.category, username: record.username, ...before },
    { ...meta, ...secret },
  );
  if (changed.length > 0) {
    await logChange(c, {
      action: 'vault_set',
      type: 'client',
      id: record.clientId,
      summary: `Vault entry changed: ${meta.label} — ${changed.join(', ')}`,
    });
  }
  const entry: VaultEntry = {
    id: record.id,
    clientId: record.clientId,
    ...meta,
    updatedAt,
    review: record.review,
    importBatchId: record.importBatchId,
  };
  return c.json({ entry });
});

vaultRoutes.delete('/vault/:id', async (c) => {
  const record = await entryOr404(c);
  // A client's answer to a credential request is decided, not deleted, so the
  // request keeps its record of what became of it.
  if (record.review === 'submitted') {
    throw conflict('This login was sent by the client for review: accept or reject it instead');
  }
  await deleteVaultEntry(c.env.DB, record.id);
  await logChange(c, {
    action: 'vault_removed',
    type: 'client',
    id: record.clientId,
    summary: `Vault entry removed: ${record.label}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/**
 * Re-seal every proposed change to a vault entry that an import is holding
 * under the current key; how many rows that was. Each was sealed against its
 * entry's id, as the entry's own value is.
 */
export async function resealImportProposals(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<number> {
  let resealed = 0;
  for (const row of await listSealedProposals(db, options.organizationId)) {
    if (!needsReseal(row.sealed, options)) {
      continue;
    }
    const text = await openOrgSealed(db, keys, row.organizationId, row.sealed, row.targetId);
    await replaceSealedProposal(
      db,
      row.id,
      row.sealed,
      await sealOrgValue(db, keys, row.organizationId, text, row.targetId),
    );
    resealed += 1;
  }
  return resealed;
}

/** Re-seal vault entries under their organization's current key; how many rows that was. */
export async function resealVault(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<number> {
  let resealed = 0;
  for (const row of await listVaultSealed(db, options.organizationId)) {
    if (!needsReseal(row.sealed, options)) {
      continue;
    }
    const text = await openOrgSealed(db, keys, row.organizationId, row.sealed, row.id);
    await replaceVaultSealed(
      db,
      row.id,
      row.sealed,
      await sealOrgValue(db, keys, row.organizationId, text, row.id),
    );
    resealed += 1;
  }
  return resealed;
}
