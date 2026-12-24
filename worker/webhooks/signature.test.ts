// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { signedPayload } from '../crypto/hmac.ts';
import { signWebhookPayload, verifyWebhookSignature } from './signature.ts';

// The signing scheme against a vector computed independently (Node's
// `createHmac('sha256', SECRET).update(`${TIMESTAMP}.${BODY}`)`), and the
// receiver's check: the right secret, timestamp, and body verify; any one
// of them changed does not.

const SECRET = 'whsec-test-secret';
const TIMESTAMP = '2026-09-06T12:00:00.000Z';
const BODY = '{"id":"abc","event":"change"}';
const EXPECTED_HMAC = '30f9396028b4dada2211a37f756e2056ef41e4d76c4bb08a3abd2c6326858984';

describe('signWebhookPayload', () => {
  it('is sha256= and the hex HMAC-SHA256 of timestamp.body under the secret', async () => {
    expect(await signWebhookPayload(SECRET, TIMESTAMP, BODY)).toBe(`sha256=${EXPECTED_HMAC}`);
    expect(signedPayload(TIMESTAMP, BODY)).toBe(`${TIMESTAMP}.${BODY}`);
  });

  it('changes with the secret, the timestamp, and the body', async () => {
    const signature = await signWebhookPayload(SECRET, TIMESTAMP, BODY);
    expect(await signWebhookPayload('other', TIMESTAMP, BODY)).not.toBe(signature);
    expect(await signWebhookPayload(SECRET, '2026-09-06T12:00:01.000Z', BODY)).not.toBe(signature);
    expect(await signWebhookPayload(SECRET, TIMESTAMP, `${BODY} `)).not.toBe(signature);
  });
});

describe('verifyWebhookSignature', () => {
  it('accepts the genuine signature and refuses a forged, truncated, or re-timed one', async () => {
    const signature = await signWebhookPayload(SECRET, TIMESTAMP, BODY);
    expect(await verifyWebhookSignature(SECRET, TIMESTAMP, BODY, signature)).toBe(true);
    expect(await verifyWebhookSignature('other', TIMESTAMP, BODY, signature)).toBe(false);
    expect(await verifyWebhookSignature(SECRET, TIMESTAMP, BODY, signature.slice(0, -1))).toBe(
      false,
    );
    expect(await verifyWebhookSignature(SECRET, TIMESTAMP, BODY, `${signature}0`)).toBe(false);
    expect(await verifyWebhookSignature(SECRET, '2026-01-01T00:00:00.000Z', BODY, signature)).toBe(
      false,
    );
    expect(await verifyWebhookSignature(SECRET, TIMESTAMP, '{}', signature)).toBe(false);
    expect(await verifyWebhookSignature(SECRET, TIMESTAMP, BODY, '')).toBe(false);
  });
});
