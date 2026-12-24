// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { bytesToHex } from './hex.ts';

// HMAC-SHA256 and the constant-time comparison every signature check needs,
// in one place: the outbound webhooks sign their deliveries with it
// (worker/webhooks/signature.ts), and the Stripe webhook's signature is
// checked with it (worker/billing/signature.ts). Both sign `<timestamp>.<body>`
// and write the MAC as lower-case hex.

const ALGORITHM = { name: 'HMAC', hash: 'SHA-256' } as const;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), ALGORITHM, false, [
    'sign',
  ]);
}

/** What a timestamped signature covers: the timestamp, a dot, and the body byte for byte. */
export function signedPayload(timestamp: string, body: string): string {
  return `${timestamp}.${body}`;
}

/** The hex HMAC-SHA256 of `payload` under `secret`. */
export async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const mac = await crypto.subtle.sign(
    ALGORITHM.name,
    await hmacKey(secret),
    new TextEncoder().encode(payload),
  );
  return bytesToHex(new Uint8Array(mac));
}

/**
 * Constant-time equality of two signature strings: every byte is compared
 * whatever the first difference, so a comparison leaks nothing by its timing.
 * Different lengths are unequal (a length says nothing about a MAC's bytes).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (const [index, byte] of left.entries()) {
    difference |= byte ^ (right[index] ?? 0);
  }
  return difference === 0;
}
