// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { WEBHOOK_SIGNATURE_PREFIX } from '../../shared/constants.ts';
import { constantTimeEqual, hmacSha256Hex, signedPayload } from '../crypto/hmac.ts';

// How a delivery is signed, and how a receiver checks it: HMAC-SHA256 under
// the webhook's secret over `<timestamp>.<body>`, written as
// `sha256=<hex>` in X-ProjectMap-Signature. The timestamp is bound in so a
// captured delivery cannot be replayed later without the receiver noticing
// its age. The wiki (API tokens and webhooks) has the receiver's side of this
// as a snippet.

/** The X-ProjectMap-Signature value for a delivery. */
export async function signWebhookPayload(
  secret: string,
  timestamp: string,
  body: string,
): Promise<string> {
  return `${WEBHOOK_SIGNATURE_PREFIX}${await hmacSha256Hex(secret, signedPayload(timestamp, body))}`;
}

/** Whether a header is the signature of this timestamp and body under the secret: the receiver's check. */
export async function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  body: string,
  header: string,
): Promise<boolean> {
  return constantTimeEqual(await signWebhookPayload(secret, timestamp, body), header);
}
