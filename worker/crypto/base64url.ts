// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// base64 (RFC 4648 §4, for data URIs) and base64url (§5, no padding, for
// salts, keys, and cookie payloads). Implemented over `btoa`/`atob`, which
// exist in both workerd and Node 24, so the same module serves the Worker
// and the secrets script.

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const BASE64_GROUP = 4;

/** Standard base64 with padding, as used inside a data URI. */
export function base64Encode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

/** Decode; throws on characters outside the base64url alphabet. */
export function base64UrlDecode(text: string): Uint8Array {
  if (!BASE64URL_PATTERN.test(text)) {
    throw new Error('Input is not base64url');
  }
  const padded = text.replaceAll('-', '+').replaceAll('_', '/');
  const padding = (BASE64_GROUP - (padded.length % BASE64_GROUP)) % BASE64_GROUP;
  const binary = atob(padded + '='.repeat(padding));
  // atob yields a latin1 string: exactly one UTF-16 code unit per byte, so
  // charCodeAt is total here and cannot return undefined (codePointAt can).
  // eslint-disable-next-line unicorn/prefer-code-point -- see the comment above
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
