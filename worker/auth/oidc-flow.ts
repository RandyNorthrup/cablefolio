// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  OIDC_COOKIE_NAME,
  OIDC_FLOW_TTL_SECONDS,
  OIDC_PROVIDERS,
  SIGNUP_PLANS,
} from '../../shared/constants.ts';
import { OIDC_INTENTS } from '../../shared/schemas/identity.ts';
import { hardenedCookie, signPayload, verifyPayload } from './signed-token.ts';
import type { OidcIntent, OidcProvider } from '../../shared/schemas/identity.ts';
import type { SignupPlan } from '../../shared/schemas/organization.ts';

// The provider sign-in in flight: what the callback must find when the provider
// sends the browser back — the provider, the `state` the request carried, the
// `nonce` the ID token must repeat, the PKCE verifier, what the sign-in is for,
// and — should it turn out to be a sign-up — the plan the sign-up page chose.
// It is a signed cookie (`purpose: 'oidc'`, worker/auth/signed-token.ts) rather
// than a row, so a start costs no write; the callback remembers the state it
// consumed (worker/db/oidc-states.ts) so the same answer cannot be played
// twice.
//
// The cookie is `SameSite=Lax`, the one cookie here that is not Strict: the
// provider's redirect back is a cross-site navigation, which carries a Lax
// cookie and never a Strict one. That is also why a link from the Security
// page names its account and session inside the cookie: the Strict session
// cookie is not sent to the callback.

const PURPOSE = 'oidc';

export interface OidcFlow {
  readonly provider: OidcProvider;
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly intent: OidcIntent;
  /** What an organization a sign-up makes starts on: the trial, or the Free plan. */
  readonly plan: SignupPlan;
  /** For a link: the signed-in account and the session that started it; null for a sign-in. */
  readonly userId: string | null;
  readonly sessionId: string | null;
}

export interface OidcFlowPayload extends OidcFlow {
  readonly iat: number;
  readonly exp: number;
}

export async function createFlowToken(
  secret: Uint8Array,
  nowSeconds: number,
  flow: OidcFlow,
): Promise<string> {
  const payload: OidcFlowPayload = {
    ...flow,
    iat: nowSeconds,
    exp: nowSeconds + OIDC_FLOW_TTL_SECONDS,
  };
  return await signPayload(secret, { purpose: PURPOSE, ...payload });
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isFlowPayload(value: unknown): value is OidcFlowPayload & { purpose: string } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record['purpose'] === PURPOSE &&
    (OIDC_PROVIDERS as readonly unknown[]).includes(record['provider']) &&
    (OIDC_INTENTS as readonly unknown[]).includes(record['intent']) &&
    (SIGNUP_PLANS as readonly unknown[]).includes(record['plan']) &&
    typeof record['state'] === 'string' &&
    typeof record['nonce'] === 'string' &&
    typeof record['verifier'] === 'string' &&
    isNullableText(record['userId']) &&
    isNullableText(record['sessionId']) &&
    Number.isInteger(record['iat']) &&
    Number.isInteger(record['exp'])
  );
}

/** The live sign-in a cookie names, or null for a missing, forged, tampered, or expired one. */
export async function verifyFlowToken(
  secret: Uint8Array,
  token: string,
  nowSeconds: number,
): Promise<OidcFlowPayload | null> {
  const parsed = await verifyPayload(secret, token);
  if (!isFlowPayload(parsed) || parsed.exp <= nowSeconds) {
    return null;
  }
  const { provider, state, nonce, verifier, intent, plan, userId, sessionId, iat, exp } = parsed;
  return { provider, state, nonce, verifier, intent, plan, userId, sessionId, iat, exp };
}

export function flowCookie(token: string, secure: boolean): string {
  return hardenedCookie(OIDC_COOKIE_NAME, token, OIDC_FLOW_TTL_SECONDS, secure, 'Lax');
}

export function clearFlowCookie(secure: boolean): string {
  return hardenedCookie(OIDC_COOKIE_NAME, '', 0, secure, 'Lax');
}
