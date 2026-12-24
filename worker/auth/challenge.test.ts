// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  MFA_CHALLENGE_TTL_SECONDS,
  MFA_COOKIE_NAME,
  SECRET_KEY_BYTES,
} from '../../shared/constants.ts';
import {
  challengeCookie,
  clearChallengeCookie,
  createChallengeToken,
  verifyChallengeToken,
} from './challenge.ts';
import { createSessionToken, verifySessionToken } from './session.ts';
import { signPayload, verifyPayload } from './signed-token.ts';

const secret = crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
const NOW = 1_800_000_000;

describe('challenge tokens', () => {
  it('round-trips within the challenge lifetime and expires after it', async () => {
    const token = await createChallengeToken(secret, NOW, 'user-1');
    expect(await verifyChallengeToken(secret, token, NOW + 1)).toEqual({
      sub: 'user-1',
      iat: NOW,
      exp: NOW + MFA_CHALLENGE_TTL_SECONDS,
    });
    expect(await verifyChallengeToken(secret, token, NOW + MFA_CHALLENGE_TTL_SECONDS)).toBeNull();
  });

  it('never passes as a session, and a session never passes as a challenge', async () => {
    const challenge = await createChallengeToken(secret, NOW, 'user-1');
    expect(await verifySessionToken(secret, challenge, NOW)).toBeNull();
    const session = await createSessionToken(secret, NOW, {
      sub: 'user-1',
      epoch: 0,
      sid: 'session-1',
    });
    expect(await verifyChallengeToken(secret, session, NOW)).toBeNull();
  });

  it('rejects a forged or malformed token', async () => {
    const other = crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
    const forged = await createChallengeToken(other, NOW, 'user-1');
    expect(await verifyChallengeToken(secret, forged, NOW)).toBeNull();
    expect(await verifyChallengeToken(secret, 'nope', NOW)).toBeNull();
    const notAChallenge = await signPayload(secret, { purpose: 'mfa', sub: 42 });
    expect(await verifyChallengeToken(secret, notAChallenge, NOW)).toBeNull();
  });

  it('sets and clears a hardened, short-lived cookie', () => {
    expect(challengeCookie('tok', true)).toBe(
      `${MFA_COOKIE_NAME}=tok; Path=/; HttpOnly; SameSite=Strict; Max-Age=${String(MFA_CHALLENGE_TTL_SECONDS)}; Secure`,
    );
    expect(clearChallengeCookie(false)).toBe(
      `${MFA_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
    );
  });
});

describe('signed payloads', () => {
  it('returns null for a payload that verifies but is not JSON', async () => {
    const bytes = new TextEncoder().encode('not json');
    const key = await crypto.subtle.importKey(
      'raw',
      secret,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
    const encode = (value: Uint8Array): string =>
      btoa(String.fromCodePoint(...value))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/u, '');
    expect(await verifyPayload(secret, `${encode(bytes)}.${encode(signature)}`)).toBeNull();
  });
});
