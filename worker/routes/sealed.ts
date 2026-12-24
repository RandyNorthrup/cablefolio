// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { API_ERROR, HTTP_STATUS, SECRET_KEY_BYTES } from '../../shared/constants.ts';
import {
  orgEnvelopeContext,
  orgKeyContext,
  parseEnvelope,
  seal,
  sealEnvelope,
  unseal,
  UnsealError,
} from '../crypto/aead.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';
import {
  beginOrganizationKeyRotation,
  getOrganizationKey,
  insertOrganizationKey,
  isOrganizationKeyShredded,
  listOrganizationKeys,
  type OrganizationKeyRecord,
  replaceWrappedOrganizationKey,
} from '../db/organization-keys.ts';
import { AppError } from '../http/errors.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// Everything sealed at rest goes through these helpers: the platform key from
// the environment (`CREDENTIAL_KEY`), or a 503 when it is unset. Per-user
// secrets (second-factor seeds, recovery codes) stay directly on the platform
// key via `openSealed` / `sealValue`. Per-organization secrets use envelope
// encryption via `openOrgSealed` / `sealOrgValue`: each organization holds a
// 256-bit data encryption key wrapped under the platform key, so one
// organization rotates or shreds its secrets alone.

/** The keys, or a 503 saying the feature is off. */
export function keysOf(c: Context<AppEnv>, feature: string): CredentialKeys {
  const keys = c.get('config').credentialKeys;
  if (keys === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.CREDENTIALS_UNAVAILABLE,
      `${feature} is off: CREDENTIAL_KEY is not set on the Worker`,
    );
  }
  return keys;
}

/** Open a sealed value with the current key, or the previous one during a rotation. */
export async function openSealed(
  keys: CredentialKeys,
  sealed: string,
  context: string,
): Promise<string> {
  try {
    return await unseal(keys.current, sealed, context);
  } catch (error) {
    if (!(error instanceof UnsealError) || keys.previous === null) {
      throw unreadable();
    }
    try {
      return await unseal(keys.previous, sealed, context);
    } catch {
      throw unreadable();
    }
  }
}

/** Seal a value under the current key. */
export async function sealValue(
  keys: CredentialKeys,
  plaintext: string,
  context: string,
): Promise<string> {
  return await seal(keys.current, plaintext, context);
}

/** Generate a fresh 256-bit organization data key and wrap it under `platformKeys.current`. */
async function wrapFreshOrgKey(
  platformKeys: CredentialKeys,
  organizationId: string,
): Promise<string> {
  const raw = crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
  return await seal(platformKeys.current, base64UrlEncode(raw), orgKeyContext(organizationId));
}

/** Unwrap a stored organization data key and validate its length. */
export async function unwrapOrganizationKey(
  platformKeys: CredentialKeys,
  organizationId: string,
  wrapped: string,
): Promise<Uint8Array> {
  const encoded = await openSealed(platformKeys, wrapped, orgKeyContext(organizationId));
  let bytes: Uint8Array;
  try {
    bytes = base64UrlDecode(encoded);
  } catch {
    throw unreadable();
  }
  if (bytes.length !== SECRET_KEY_BYTES) {
    throw unreadable();
  }
  return bytes;
}

/** Load the organization's wrapped data key, creating one on first write unless shredded. */
export async function ensureOrganizationKey(
  db: D1Database,
  platformKeys: CredentialKeys,
  organizationId: string,
): Promise<OrganizationKeyRecord> {
  const existing = await getOrganizationKey(db, organizationId);
  if (existing !== null) {
    return existing;
  }
  if (await isOrganizationKeyShredded(db, organizationId)) {
    throw shreddedError();
  }
  const wrapped = await wrapFreshOrgKey(platformKeys, organizationId);
  const created = await insertOrganizationKey(db, organizationId, wrapped);
  if (created === null) {
    throw shreddedError();
  }
  return created;
}

/** Start (or resume an interrupted) per-organization data key rotation, creating v1 if absent. */
export async function startOrganizationKeyRotation(
  db: D1Database,
  platformKeys: CredentialKeys,
  organizationId: string,
): Promise<OrganizationKeyRecord> {
  if (await isOrganizationKeyShredded(db, organizationId)) {
    throw shreddedError();
  }
  const existing = await getOrganizationKey(db, organizationId);
  if (existing === null) {
    return await ensureOrganizationKey(db, platformKeys, organizationId);
  }
  const wrapped = await wrapFreshOrgKey(platformKeys, organizationId);
  const started = await beginOrganizationKeyRotation(db, organizationId, wrapped);
  if (started === null) {
    throw shreddedError();
  }
  return started;
}

/** Seal an organization-scoped secret under that organization's current data key. */
export async function sealOrgValue(
  db: D1Database,
  platformKeys: CredentialKeys,
  organizationId: string,
  plaintext: string,
  context: string,
): Promise<string> {
  const record = await ensureOrganizationKey(db, platformKeys, organizationId);
  const dataKey = await unwrapOrganizationKey(platformKeys, organizationId, record.keySealed);
  return await sealEnvelope(dataKey, record.version, organizationId, plaintext, context);
}

async function tryUnsealWith(
  platformKeys: CredentialKeys,
  organizationId: string,
  wrapped: string,
  inner: string,
  innerContext: string,
): Promise<string | null> {
  const dataKey = await unwrapOrganizationKey(platformKeys, organizationId, wrapped);
  try {
    return await unseal(dataKey, inner, innerContext);
  } catch (error) {
    if (error instanceof UnsealError) {
      return null;
    }
    throw error;
  }
}

/**
 * Open an organization-scoped secret. Enveloped values (`e1.…`) fail closed
 * when the organization's key row is missing (e.g. after crypto-shredding) and
 * never fall back to the platform key. Legacy direct `v1.…` values also fail
 * closed once the organization's key is marked shredded.
 */
export async function openOrgSealed(
  db: D1Database,
  platformKeys: CredentialKeys,
  organizationId: string,
  sealed: string,
  context: string,
): Promise<string> {
  let envelope;
  try {
    envelope = parseEnvelope(sealed);
  } catch {
    throw unreadable();
  }
  if (envelope === null) {
    if (await isOrganizationKeyShredded(db, organizationId)) {
      throw shreddedError();
    }
    return await openSealed(platformKeys, sealed, context);
  }
  const record = await getOrganizationKey(db, organizationId);
  if (record === null) {
    throw unreadable();
  }
  const innerContext = orgEnvelopeContext(organizationId, context);
  const order =
    envelope.version === record.version || record.previousKeySealed === null
      ? [record.keySealed, record.previousKeySealed]
      : [record.previousKeySealed, record.keySealed];
  for (const wrapped of order) {
    if (wrapped === null) {
      continue;
    }
    const opened = await tryUnsealWith(
      platformKeys,
      organizationId,
      wrapped,
      envelope.inner,
      innerContext,
    );
    if (opened !== null) {
      return opened;
    }
  }
  throw unreadable();
}

/**
 * Re-wrap every organization's data key (and in-flight previous key, if any)
 * under `platformKeys.current` during a platform KEK rotation. Returns how
 * many wrapped key values were re-sealed.
 */
export async function rewrapOrganizationKeys(
  db: D1Database,
  platformKeys: CredentialKeys,
): Promise<number> {
  let resealed = 0;
  for (const listed of await listOrganizationKeys(db)) {
    let record: OrganizationKeyRecord | null = listed;
    while (record !== null) {
      const context = orgKeyContext(record.organizationId);
      const rewrap = async (wrapped: string): Promise<string> =>
        await seal(platformKeys.current, await openSealed(platformKeys, wrapped, context), context);
      const previous =
        record.previousKeySealed === null ? null : await rewrap(record.previousKeySealed);
      if (
        await replaceWrappedOrganizationKey(db, record, await rewrap(record.keySealed), previous)
      ) {
        resealed += previous === null ? 1 : 2;
        break;
      }
      // The organization rotated its own key meanwhile: wrap what is there now.
      record = await getOrganizationKey(db, record.organizationId);
    }
  }
  return resealed;
}

/** Scope for re-sealing organization-owned secrets during KEK or DEK rotation. */
export interface ResealOptions {
  /** Limit re-sealing to one organization (per-organization DEK rotation). */
  readonly organizationId?: string;
  /** Only upgrade legacy direct `v1.` values into `e1.` envelopes (platform KEK rotation). */
  readonly legacyOnly?: boolean;
  /** Only values sealed under an older version of the organization's key than this one. */
  readonly version?: number;
}

/**
 * Whether a re-seal has this stored secret to do: one in the legacy direct
 * `v1.` format always, and an envelope unless it is already under the version
 * asked for. A value in no known format is left to the caller's own opening
 * of it, which says so; a pass over legacy values alone passes it by.
 */
export function needsReseal(
  sealed: string,
  { legacyOnly = false, version }: ResealOptions,
): boolean {
  try {
    const envelope = parseEnvelope(sealed);
    return (
      envelope === null || (!legacyOnly && (version === undefined || envelope.version < version))
    );
  } catch {
    return !legacyOnly;
  }
}

function unreadable(): AppError {
  return new AppError(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    API_ERROR.CREDENTIALS_UNAVAILABLE,
    'A stored secret does not open with the configured key',
  );
}

function shreddedError(): AppError {
  return new AppError(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    API_ERROR.CREDENTIALS_UNAVAILABLE,
    'This organization’s encryption key has been destroyed',
  );
}
