// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from '../../shared/constants.ts';
import { hardenedCookie, signPayload, verifyPayload } from './signed-token.ts';

// Session tokens (worker/auth/signed-token.ts) whose payload is
// `{ purpose: 'session', iat, exp, sub, epoch, sid }`: issued and expiry
// times in Unix seconds, the account id, the account's session epoch
// (bumped when its password changes, so every older token stops matching),
// and the id of the session row (migration 0019) the token names. The
// signature keeps a forged or tampered token from costing a database read;
// the row decides whether the session is still live. Rotating
// SESSION_SECRET invalidates every token at once.

const PURPOSE = 'session';

export interface SessionSubject {
  readonly sub: string;
  readonly epoch: number;
  /** The `sessions` row this token names. */
  readonly sid: string;
}

export interface SessionPayload extends SessionSubject {
  readonly iat: number;
  readonly exp: number;
}

export async function createSessionToken(
  secret: Uint8Array,
  nowSeconds: number,
  subject: SessionSubject,
): Promise<string> {
  const payload: SessionPayload = {
    iat: nowSeconds,
    exp: nowSeconds + SESSION_MAX_AGE_SECONDS,
    sub: subject.sub,
    epoch: subject.epoch,
    sid: subject.sid,
  };
  return await signPayload(secret, { purpose: PURPOSE, ...payload });
}

function isSessionPayload(value: unknown): value is SessionPayload & { purpose: string } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record['purpose'] === PURPOSE &&
    Number.isInteger(record['iat']) &&
    Number.isInteger(record['exp']) &&
    typeof record['sub'] === 'string' &&
    Number.isInteger(record['epoch']) &&
    typeof record['sid'] === 'string'
  );
}

/**
 * Verify a token. Returns the payload when the signature is valid, the
 * purpose is a session, and the token has not expired; returns `null` for
 * anything else — a null here means "no session", never an error to hide.
 */
export async function verifySessionToken(
  secret: Uint8Array,
  token: string,
  nowSeconds: number,
): Promise<SessionPayload | null> {
  const parsed = await verifyPayload(secret, token);
  if (!isSessionPayload(parsed) || parsed.exp <= nowSeconds) {
    return null;
  }
  const { iat, exp, sub, epoch, sid } = parsed;
  return { iat, exp, sub, epoch, sid };
}

export function sessionCookie(token: string, secure: boolean): string {
  return hardenedCookie(SESSION_COOKIE_NAME, token, SESSION_MAX_AGE_SECONDS, secure);
}

export function clearSessionCookie(secure: boolean): string {
  return hardenedCookie(SESSION_COOKIE_NAME, '', 0, secure);
}
