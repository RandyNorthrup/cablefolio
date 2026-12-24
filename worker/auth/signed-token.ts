// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';

// HMAC-signed JSON tokens: `<payload b64url>.<HMAC-SHA256 b64url>`. The
// session cookie, the sign-in challenge cookie (second factor pending), and
// the provider sign-in cookie are each one of these, under the same
// SESSION_SECRET; the payload's `purpose` field keeps one from ever passing
// as another.

const HMAC_ALGORITHM = { name: 'HMAC', hash: 'SHA-256' } as const;
const TOKEN_PARTS = 2;

async function hmacKey(secret: Uint8Array, usages: string[]): Promise<CryptoKey> {
  return await crypto.subtle.importKey('raw', secret, HMAC_ALGORITHM, false, usages);
}

/** Sign a JSON payload into a token. */
export async function signPayload(secret: Uint8Array, payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const key = await hmacKey(secret, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign(HMAC_ALGORITHM, key, bytes));
  return `${base64UrlEncode(bytes)}.${base64UrlEncode(signature)}`;
}

/**
 * The parsed payload of a token whose signature verifies, or null for
 * anything else (malformed, forged, tampered, not JSON). The caller checks
 * the payload's shape, purpose, and expiry.
 */
export async function verifyPayload(secret: Uint8Array, token: string): Promise<unknown> {
  const parts = token.split('.');
  if (parts.length !== TOKEN_PARTS) {
    return null;
  }
  const [payloadText, signatureText] = parts;
  let bytes: Uint8Array;
  let signature: Uint8Array;
  try {
    bytes = base64UrlDecode(payloadText ?? '');
    signature = base64UrlDecode(signatureText ?? '');
  } catch {
    return null;
  }
  const key = await hmacKey(secret, ['verify']);
  if (!(await crypto.subtle.verify(HMAC_ALGORITHM, key, signature, bytes))) {
    return null;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/**
 * A `Set-Cookie` value with every hardening attribute. `Secure` is set only
 * when the request arrived over HTTPS: production always does; the local
 * dev server is plain HTTP and WebKit refuses Secure cookies there. Every
 * cookie is `SameSite=Strict` but the provider sign-in's (worker/auth/oidc-flow.ts),
 * which must come back on the provider's cross-site redirect and so is `Lax`.
 */
export function hardenedCookie(
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
  sameSite: 'Strict' | 'Lax' = 'Strict',
): string {
  const attributes = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${String(maxAge)}`,
  ];
  if (secure) {
    attributes.push('Secure');
  }
  return attributes.join('; ');
}

/** Read one cookie value from a `Cookie` header. */
export function readCookie(header: string | null, name: string): string | undefined {
  if (header === null) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return undefined;
}
