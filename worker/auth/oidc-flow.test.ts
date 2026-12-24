// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  OIDC_COOKIE_NAME,
  OIDC_FLOW_TTL_SECONDS,
  SECRET_KEY_BYTES,
} from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';
import { createChallengeToken } from './challenge.ts';
import {
  clearFlowCookie,
  createFlowToken,
  flowCookie,
  type OidcFlow,
  verifyFlowToken,
} from './oidc-flow.ts';

// The provider sign-in's cookie: signed, ten minutes, Lax, naming its provider,
// state, nonce, verifier, and intent; anything forged, tampered, expired, or of
// another purpose reads as no sign-in.

const NOW = 1_800_000_000;
const FLOW: OidcFlow = {
  provider: 'google',
  state: 'state-1',
  nonce: 'nonce-1',
  verifier: 'verifier-1',
  intent: 'link',
  plan: 'trial',
  userId: 'user-1',
  sessionId: 'session-1',
};

function secret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
}

describe('the pm_oidc cookie', () => {
  it('carries the sign-in it was made for, for ten minutes', async () => {
    const key = secret();
    const token = await createFlowToken(key, NOW, FLOW);
    expect(await verifyFlowToken(key, token, NOW)).toEqual({
      ...FLOW,
      iat: NOW,
      exp: NOW + OIDC_FLOW_TTL_SECONDS,
    });
    expect(await verifyFlowToken(key, token, NOW + OIDC_FLOW_TTL_SECONDS)).toBeNull();
  });

  it('reads a forged, tampered, or other-purpose token as no sign-in', async () => {
    const key = secret();
    const token = await createFlowToken(key, NOW, FLOW);
    expect(await verifyFlowToken(secret(), token, NOW)).toBeNull();
    const [payload = '', signature = ''] = token.split('.', 2);
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as object;
    const rewritten = base64UrlEncode(
      new TextEncoder().encode(JSON.stringify({ ...claims, state: 'chosen' })),
    );
    expect(await verifyFlowToken(key, `${rewritten}.${signature}`, NOW)).toBeNull();
    // A second-factor challenge under the same secret is not a provider sign-in.
    expect(
      await verifyFlowToken(key, await createChallengeToken(key, NOW, 'user-1'), NOW),
    ).toBeNull();
    expect(
      await verifyFlowToken(
        key,
        await createFlowToken(key, NOW, { ...FLOW, intent: 'other' as 'link' }),
        NOW,
      ),
    ).toBeNull();
  });

  it('is HttpOnly and Lax, because the provider’s redirect back is a cross-site navigation', () => {
    const set = flowCookie('value', true);
    expect(set).toContain(`${OIDC_COOKIE_NAME}=value`);
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Lax');
    expect(set).toContain('Secure');
    expect(set).toContain(`Max-Age=${String(OIDC_FLOW_TTL_SECONDS)}`);
    expect(clearFlowCookie(false)).toContain('Max-Age=0');
    expect(clearFlowCookie(false)).not.toContain('Secure');
  });
});
