// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CREDENTIAL_IV_BYTES } from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from './base64url.ts';

// Authenticated encryption for stored device credentials: AES-256-GCM under
// a key that lives only in a Worker secret. A sealed value is
// `v1.<iv b64url>.<ciphertext+tag b64url>`; the IV is fresh per seal. The
// item's id is bound in as associated data, so a ciphertext copied onto
// another item's row fails to open. Anything that does not open — a
// tampered byte, a wrong key, a foreign id — throws; the caller decides
// what to say, and never returns a partial plaintext.

const ALGORITHM = 'AES-GCM';
const FORMAT_VERSION = 'v1';
const ENVELOPE_VERSION = 'e1';
const SEALED_PARTS = 3;
const ENVELOPE_PARTS = 5;
const VERSION_PATTERN = /^[1-9]\d*$/u;

export interface ParsedEnvelope {
  readonly version: number;
  /** Inner `v1.<iv>.<ct>` sealed under the organization's data encryption key. */
  readonly inner: string;
}

/** Associated data binding a wrapped organization data key to its organization. */
export function orgKeyContext(organizationId: string): string {
  return `org-key:${organizationId}`;
}

/** Associated data binding an enveloped row secret to both its organization and record. */
export function orgEnvelopeContext(organizationId: string, context: string): string {
  return `org:${organizationId}:${context}`;
}

/**
 * Encrypt `plaintext` under an organization's data encryption key and wrap it
 * with the envelope header `e1.<version>.v1.<iv>.<ct>`.
 */
export async function sealEnvelope(
  dataKey: Uint8Array,
  version: number,
  organizationId: string,
  plaintext: string,
  context: string,
): Promise<string> {
  const inner = await seal(dataKey, plaintext, orgEnvelopeContext(organizationId, context));
  return `${ENVELOPE_VERSION}.${String(version)}.${inner}`;
}

/**
 * Split an enveloped value (`e1.<version>.v1.<iv>.<ct>`), or return null for
 * legacy direct `v1.<iv>.<ct>` values sealed before per-organization keys.
 * A malformed `e1.` value throws UnsealError rather than falling back to legacy.
 */
export function parseEnvelope(sealed: string): ParsedEnvelope | null {
  if (!sealed.startsWith(`${ENVELOPE_VERSION}.`)) {
    return null;
  }
  const parts = sealed.split('.');
  const [prefix, versionText, innerVersion, ivText, bodyText] = parts;
  if (
    parts.length !== ENVELOPE_PARTS ||
    prefix !== ENVELOPE_VERSION ||
    versionText === undefined ||
    !VERSION_PATTERN.test(versionText) ||
    innerVersion !== FORMAT_VERSION ||
    ivText === undefined ||
    bodyText === undefined
  ) {
    throw new UnsealError('Sealed envelope is not in a known format');
  }
  const version = Number(versionText);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new UnsealError('Sealed envelope version is invalid');
  }
  return { version, inner: `${innerVersion}.${ivText}.${bodyText}` };
}

export class UnsealError extends Error {
  override readonly name = 'UnsealError';
}

async function aesKey(key: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  return await crypto.subtle.importKey('raw', key, { name: ALGORITHM }, false, [usage]);
}

function associatedData(context: string): Uint8Array {
  return new TextEncoder().encode(context);
}

/** Encrypt `plaintext` under `key`, bound to `context` (the owning item's id). */
export async function seal(key: Uint8Array, plaintext: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(CREDENTIAL_IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv, additionalData: associatedData(context) },
    await aesKey(key, 'encrypt'),
    new TextEncoder().encode(plaintext),
  );
  return `${FORMAT_VERSION}.${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(sealed))}`;
}

/** Decrypt a value sealed by `seal` under the same key and context; throws UnsealError otherwise. */
export async function unseal(key: Uint8Array, sealed: string, context: string): Promise<string> {
  const parts = sealed.split('.');
  const [version, ivText, bodyText] = parts;
  if (
    parts.length !== SEALED_PARTS ||
    version !== FORMAT_VERSION ||
    ivText === undefined ||
    bodyText === undefined
  ) {
    throw new UnsealError('Sealed value is not in a known format');
  }
  let iv: Uint8Array;
  let body: Uint8Array;
  try {
    iv = base64UrlDecode(ivText);
    body = base64UrlDecode(bodyText);
  } catch {
    throw new UnsealError('Sealed value is not base64url');
  }
  if (iv.length !== CREDENTIAL_IV_BYTES) {
    throw new UnsealError('Sealed value has a malformed IV');
  }
  try {
    const opened = await crypto.subtle.decrypt(
      { name: ALGORITHM, iv, additionalData: associatedData(context) },
      await aesKey(key, 'decrypt'),
      body,
    );
    return new TextDecoder().decode(opened);
  } catch {
    throw new UnsealError('Sealed value does not open with this key');
  }
}
