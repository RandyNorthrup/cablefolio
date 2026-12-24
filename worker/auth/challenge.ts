// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MFA_CHALLENGE_TTL_SECONDS, MFA_COOKIE_NAME } from '../../shared/constants.ts';
import { hardenedCookie, signPayload, verifyPayload } from './signed-token.ts';

// The sign-in challenge: a password has been accepted for an account that
// uses a second factor, and the session is not opened until a code is.
// The challenge is a short-lived signed cookie naming the account
// (`purpose: 'mfa'`), so the code step needs no server-side state and a
// session token can never be mistaken for a challenge or the reverse.

const PURPOSE = 'mfa';

export interface ChallengePayload {
  readonly sub: string;
  readonly iat: number;
  readonly exp: number;
}

export async function createChallengeToken(
  secret: Uint8Array,
  nowSeconds: number,
  sub: string,
): Promise<string> {
  const payload: ChallengePayload = {
    sub,
    iat: nowSeconds,
    exp: nowSeconds + MFA_CHALLENGE_TTL_SECONDS,
  };
  return await signPayload(secret, { purpose: PURPOSE, ...payload });
}

function isChallengePayload(value: unknown): value is ChallengePayload & { purpose: string } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record['purpose'] === PURPOSE &&
    typeof record['sub'] === 'string' &&
    Number.isInteger(record['iat']) &&
    Number.isInteger(record['exp'])
  );
}

/** The account a live challenge names, or null. */
export async function verifyChallengeToken(
  secret: Uint8Array,
  token: string,
  nowSeconds: number,
): Promise<ChallengePayload | null> {
  const parsed = await verifyPayload(secret, token);
  if (!isChallengePayload(parsed) || parsed.exp <= nowSeconds) {
    return null;
  }
  const { sub, iat, exp } = parsed;
  return { sub, iat, exp };
}

export function challengeCookie(token: string, secure: boolean): string {
  return hardenedCookie(MFA_COOKIE_NAME, token, MFA_CHALLENGE_TTL_SECONDS, secure);
}

export function clearChallengeCookie(secure: boolean): string {
  return hardenedCookie(MFA_COOKIE_NAME, '', 0, secure);
}
