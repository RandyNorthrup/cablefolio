// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { STRIPE_SIGNATURE_TOLERANCE_SECONDS } from '../../shared/constants.ts';
import { constantTimeEqual, hmacSha256Hex, signedPayload } from '../crypto/hmac.ts';

// The Stripe webhook's signature, checked as Stripe documents it: the
// `Stripe-Signature` header is `t=<unix seconds>` and one or more `v1=<hex>`
// (more than one while the endpoint's secret is being rolled), each the
// HMAC-SHA256 of `<t>.<raw body>` under the endpoint's signing secret. An event
// is genuine when any `v1` matches, by a constant-time comparison, and fresh
// when `t` is within five minutes of now either way, so a captured delivery
// cannot be replayed later. `v0` and any other scheme are ignored. Nothing here
// reads a request: the route hands in the header, the body exactly as it
// arrived, and the time.

/** Why a delivery was refused; the reply is the same 400 for each. */
export type SignatureRefusal = 'malformed' | 'mismatch' | 'stale';

export type SignatureCheck =
  | { readonly ok: true; readonly timestamp: number }
  | { readonly ok: false; readonly reason: SignatureRefusal };

/** The scheme Stripe signs with today; `v0` is its test-mode legacy and is never trusted. */
const SIGNATURE_SCHEME = 'v1';
const TIMESTAMP_KEY = 't';
const DIGITS = /^\d+$/u;
const DECIMAL = 10;

interface ParsedHeader {
  readonly timestamp: number | null;
  readonly signatures: readonly string[];
}

/** The header's timestamp and its `v1` signatures; anything else in it is ignored. */
function parseHeader(header: string): ParsedHeader {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (separator < 1 || value === '') {
      continue;
    }
    if (key === TIMESTAMP_KEY && DIGITS.test(value)) {
      timestamp = Number.parseInt(value, DECIMAL);
    } else if (key === SIGNATURE_SCHEME) {
      signatures.push(value);
    }
  }
  return { timestamp, signatures };
}

/** `t=…,v1=…` for a body: what Stripe sends, and what the tests sign their fixtures with. */
export async function stripeSignatureHeader(
  secret: string,
  timestamp: number,
  body: string,
): Promise<string> {
  const mac = await hmacSha256Hex(secret, signedPayload(String(timestamp), body));
  return `${TIMESTAMP_KEY}=${String(timestamp)},${SIGNATURE_SCHEME}=${mac}`;
}

/**
 * Whether a delivery is Stripe's: genuine under the endpoint's secret, then
 * fresh. The signature is checked before the age, as Stripe's own libraries
 * do, so an old delivery that is genuine is told apart from a forged one.
 */
export async function verifyStripeSignature(
  secret: string,
  header: string | null,
  body: string,
  nowSeconds: number,
): Promise<SignatureCheck> {
  const { timestamp, signatures } = parseHeader(header ?? '');
  if (timestamp === null || signatures.length === 0) {
    return { ok: false, reason: 'malformed' };
  }
  const expected = await hmacSha256Hex(secret, signedPayload(String(timestamp), body));
  if (!signatures.some((signature) => constantTimeEqual(expected, signature))) {
    return { ok: false, reason: 'mismatch' };
  }
  if (Math.abs(nowSeconds - timestamp) > STRIPE_SIGNATURE_TOLERANCE_SECONDS) {
    return { ok: false, reason: 'stale' };
  }
  return { ok: true, timestamp };
}
