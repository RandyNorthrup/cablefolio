// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  SECRET_KEY_BYTES,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from '../../shared/constants.ts';
import { base64UrlEncode } from '../crypto/base64url.ts';
import {
  clearSessionCookie,
  createSessionToken,
  sessionCookie,
  verifySessionToken,
} from './session.ts';
import { readCookie } from './signed-token.ts';

const secret = crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
const otherSecret = crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
const NOW = 1_800_000_000;
const SUBJECT = { sub: 'user-1', epoch: 3, sid: 'session-1' };

describe('session tokens', () => {
  it('round-trips a freshly issued token', async () => {
    const token = await createSessionToken(secret, NOW, SUBJECT);
    const payload = await verifySessionToken(secret, token, NOW + 1);
    expect(payload).toEqual({ iat: NOW, exp: NOW + SESSION_MAX_AGE_SECONDS, ...SUBJECT });
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await createSessionToken(otherSecret, NOW, SUBJECT);
    expect(await verifySessionToken(secret, token, NOW)).toBeNull();
  });

  it('rejects a tampered payload even with the original signature', async () => {
    const token = await createSessionToken(secret, NOW, SUBJECT);
    const [, signature] = token.split('.');
    const forged = base64UrlEncode(
      new TextEncoder().encode(
        JSON.stringify({ iat: NOW, exp: NOW + SESSION_MAX_AGE_SECONDS * 10 }),
      ),
    );
    expect(await verifySessionToken(secret, `${forged}.${signature ?? ''}`, NOW)).toBeNull();
  });

  it('rejects an expired token', async () => {
    const token = await createSessionToken(secret, NOW, SUBJECT);
    expect(await verifySessionToken(secret, token, NOW + SESSION_MAX_AGE_SECONDS)).toBeNull();
  });

  it('rejects malformed tokens without throwing', async () => {
    expect(await verifySessionToken(secret, '', NOW)).toBeNull();
    expect(await verifySessionToken(secret, 'only-one-part', NOW)).toBeNull();
    expect(await verifySessionToken(secret, 'a.b.c', NOW)).toBeNull();
    expect(await verifySessionToken(secret, 'not+base64url.AAAA', NOW)).toBeNull();
  });

  it('rejects a validly signed payload that is not a session', async () => {
    const token = await signedToken('"just a string"');
    expect(await verifySessionToken(secret, token, NOW)).toBeNull();
  });

  it('rejects a token from before sessions had rows (no sid), even when validly signed', async () => {
    const token = await signedToken(
      JSON.stringify({ iat: NOW, exp: NOW + SESSION_MAX_AGE_SECONDS, sub: 'user-1', epoch: 3 }),
    );
    expect(await verifySessionToken(secret, token, NOW)).toBeNull();
  });
});

/** A token whose signature is genuine but whose payload is whatever the test says. */
async function signedToken(payloadText: string): Promise<string> {
  const bytes = new TextEncoder().encode(payloadText);
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
  return `${base64UrlEncode(bytes)}.${base64UrlEncode(signature)}`;
}

describe('cookies', () => {
  it('sets every hardening attribute and Secure only over HTTPS', () => {
    const secure = sessionCookie('tok', true);
    expect(secure).toBe(
      `${SESSION_COOKIE_NAME}=tok; Path=/; HttpOnly; SameSite=Strict; Max-Age=${String(SESSION_MAX_AGE_SECONDS)}; Secure`,
    );
    expect(sessionCookie('tok', false)).not.toContain('Secure');
  });

  it('clears with a zero max-age', () => {
    expect(clearSessionCookie(true)).toBe(
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure`,
    );
  });

  it('reads a named cookie out of a header', () => {
    expect(readCookie(`a=1; ${SESSION_COOKIE_NAME}=abc.def; b=2`, SESSION_COOKIE_NAME)).toBe(
      'abc.def',
    );
    expect(readCookie('a=1; junk; b=2', SESSION_COOKIE_NAME)).toBeUndefined();
    expect(readCookie(null, SESSION_COOKIE_NAME)).toBeUndefined();
  });
});
