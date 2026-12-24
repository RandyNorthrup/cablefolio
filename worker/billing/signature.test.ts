// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { STRIPE_SIGNATURE_TOLERANCE_SECONDS } from '../../shared/constants.ts';
import { stripeSignatureHeader, verifyStripeSignature } from './signature.ts';

// The Stripe webhook's signature against MACs computed independently (Node's
// `createHmac('sha256', secret).update(`${t}.${body}`)`), as Stripe documents
// the scheme: the genuine header verifies; a wrong secret, a changed body, a
// stale or future timestamp, a malformed header, and a MAC cut short or
// lengthened do not; any one `v1` of several may match (a secret being rolled);
// `v0` never does.

const SECRET = 'whsec_unit';
const BODY = '{"id":"evt_1","type":"invoice.paid"}';
const NOW = 1_800_000_000;

/** The MAC of `NOW.BODY` under SECRET, and under the secret being rolled away from. */
const GENUINE = '4c182ffa701771b5a0c3819c71d11816923dfa973cdd0e7fb99289cdfa5f7d7c';
const ROLLED_AWAY = '72885ad5888a92d69d975d5a971a3f58c4d939d0dcd25a4dc403e8ed291eb618';

describe('stripeSignatureHeader', () => {
  it('is t= and v1= the hex HMAC-SHA256 of t.body under the secret', async () => {
    expect(await stripeSignatureHeader(SECRET, NOW, BODY)).toBe(`t=${String(NOW)},v1=${GENUINE}`);
  });
});

describe('verifyStripeSignature', () => {
  it('accepts the genuine signature and says when it was made', async () => {
    const header = await stripeSignatureHeader(SECRET, NOW, BODY);
    expect(await verifyStripeSignature(SECRET, header, BODY, NOW)).toEqual({
      ok: true,
      timestamp: NOW,
    });
  });

  it('refuses another secret’s signature and a changed body', async () => {
    const header = await stripeSignatureHeader(SECRET, NOW, BODY);
    expect(await verifyStripeSignature('whsec_other', header, BODY, NOW)).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(await verifyStripeSignature(SECRET, header, `${BODY} `, NOW)).toEqual({
      ok: false,
      reason: 'mismatch',
    });
  });

  it('refuses a genuine signature older or newer than five minutes, and keeps one at the edge', async () => {
    const header = await stripeSignatureHeader(SECRET, NOW, BODY);
    const edge = NOW + STRIPE_SIGNATURE_TOLERANCE_SECONDS;
    expect(await verifyStripeSignature(SECRET, header, BODY, edge)).toMatchObject({ ok: true });
    expect(await verifyStripeSignature(SECRET, header, BODY, edge + 1)).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(
      await verifyStripeSignature(
        SECRET,
        header,
        BODY,
        NOW - STRIPE_SIGNATURE_TOLERANCE_SECONDS - 1,
      ),
    ).toEqual({ ok: false, reason: 'stale' });
  });

  it('refuses a MAC cut short, lengthened, or one character off, whatever its prefix', async () => {
    const genuine = GENUINE;
    const flipped = `${genuine.slice(0, -1)}${genuine.endsWith('0') ? '1' : '0'}`;
    for (const signature of [
      genuine.slice(0, -1),
      `${genuine}0`,
      flipped,
      genuine.slice(0, 8),
      '',
    ]) {
      expect(
        await verifyStripeSignature(SECRET, `t=${String(NOW)},v1=${signature}`, BODY, NOW),
      ).toMatchObject({ ok: false });
    }
  });

  it('accepts any one v1 of several, and never a v0', async () => {
    const genuine = GENUINE;
    const rolled = `t=${String(NOW)},v1=${ROLLED_AWAY},v1=${genuine}`;
    expect(await verifyStripeSignature(SECRET, rolled, BODY, NOW)).toMatchObject({ ok: true });
    expect(
      await verifyStripeSignature(SECRET, `t=${String(NOW)},v0=${genuine}`, BODY, NOW),
    ).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a header without a timestamp, without a signature, or none at all', async () => {
    const genuine = GENUINE;
    for (const header of [
      `v1=${genuine}`,
      `t=${String(NOW)}`,
      `t=soon,v1=${genuine}`,
      `=${String(NOW)},v1=`,
      '',
      null,
    ]) {
      expect(await verifyStripeSignature(SECRET, header, BODY, NOW)).toEqual({
        ok: false,
        reason: 'malformed',
      });
    }
  });
});
