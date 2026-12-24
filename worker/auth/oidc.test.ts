// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  HTTP_STATUS,
  OIDC_CLOCK_SKEW_SECONDS,
  OIDC_JWKS_MAX_AGE_SECONDS,
} from '../../shared/constants.ts';
import { base64UrlEncode } from '../crypto/base64url.ts';
import {
  authorizationUrl,
  cacheSeconds,
  exchangeCode,
  type Fetcher,
  GOOGLE,
  KeySet,
  MICROSOFT,
  OidcRejection,
  pkceChallenge,
  type ProviderDefinition,
  type RejectionReason,
  verifyIdToken,
} from './oidc.ts';

// The ID token's checks against tokens signed with RS256 by a key pair made
// here with WebCrypto, the provider's keys served by a fetch handed in, so
// nothing reaches the network. Each refusal the plan names — the wrong issuer,
// audience, or nonce, an expired token, a bad signature — is its own case,
// beside a token that passes.

const CLIENT = { clientId: 'client-123.apps.example', clientSecret: 'shh' };
const NOW = 1_800_000_000;
const NONCE = 'nonce-abc';
const TENANT = '72f988bf-86f1-41af-91ab-2d7cd011db47';
const RSA = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
} as const;

/** A key pair as WebCrypto makes one. */
interface KeyPair {
  readonly publicKey: CryptoKey;
  readonly privateKey: CryptoKey;
}

interface Signer {
  readonly kid: string;
  readonly keys: KeyPair;
}

async function signer(kid: string): Promise<Signer> {
  return {
    kid,
    keys: (await crypto.subtle.generateKey(RSA, true, ['sign', 'verify'])) as KeyPair,
  };
}

async function jwk(key: Signer): Promise<JsonWebKey & { kid: string }> {
  const exported = (await crypto.subtle.exportKey('jwk', key.keys.publicKey)) as JsonWebKey;
  return { ...exported, kid: key.kid, use: 'sig', alg: 'RS256' };
}

function part(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

async function sign(
  key: Signer,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
): Promise<string> {
  const signed = `${part({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header })}.${part(claims)}`;
  const signature = await crypto.subtle.sign(
    RSA,
    key.keys.privateKey,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/** A token endpoint that refuses every code, as a provider does a spent or forged one. */
const refusing: Fetcher = async () =>
  await Promise.resolve(
    Response.json({ error: 'invalid_grant' }, { status: HTTP_STATUS.BAD_REQUEST }),
  );

/** A keys endpoint that serves `keys` and counts how often it was asked. */
function keysEndpoint(
  keys: () => Promise<readonly JsonWebKey[]>,
  cacheControl = 'public, max-age=3600',
): { readonly fetcher: Fetcher; readonly calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    calls.push(url);
    return Response.json({ keys: await keys() }, { headers: { 'Cache-Control': cacheControl } });
  };
  return { fetcher, calls };
}

function googleClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://accounts.google.com',
    aud: CLIENT.clientId,
    azp: CLIENT.clientId,
    sub: '1098765',
    email: 'Ana@Example.com',
    email_verified: true,
    hd: 'example.com',
    name: 'Ana Ruiz',
    iat: NOW - 10,
    exp: NOW + 3600,
    nonce: NONCE,
    ...overrides,
  };
}

async function reasonOf(promise: Promise<unknown>): Promise<RejectionReason | 'accepted'> {
  try {
    await promise;
    return 'accepted';
  } catch (error) {
    if (error instanceof OidcRejection) {
      return error.reason;
    }
    throw error;
  }
}

async function setup(provider: ProviderDefinition = GOOGLE) {
  const key = await signer('k1');
  const { fetcher, calls } = keysEndpoint(async () => [await jwk(key)]);
  const keys = new KeySet(fetcher);
  const verify = async (token: string, nonce = NONCE, now = NOW) =>
    await verifyIdToken(token, { provider, clientId: CLIENT.clientId, nonce, now, keys });
  return { key, keys, calls, verify };
}

describe('verifyIdToken (RS256 against the provider’s keys)', () => {
  it('accepts a good Google token and reads who it names', async () => {
    const { key, verify } = await setup();
    expect(await verify(await sign(key, googleClaims()))).toEqual({
      subject: '1098765',
      email: 'ana@example.com',
      vouched: true,
      name: 'Ana Ruiz',
    });
  });

  it('refuses the wrong issuer, audience, authorized party, and nonce', async () => {
    const { key, verify } = await setup();
    expect(
      await reasonOf(verify(await sign(key, googleClaims({ iss: 'https://evil.example' })))),
    ).toBe('issuer');
    expect(await reasonOf(verify(await sign(key, googleClaims({ aud: 'someone-else' }))))).toBe(
      'audience',
    );
    expect(
      await reasonOf(
        verify(await sign(key, googleClaims({ aud: [CLIENT.clientId, 'b'], azp: undefined }))),
      ),
    ).toBe('authorized_party');
    expect(await reasonOf(verify(await sign(key, googleClaims({ azp: 'b' }))))).toBe(
      'authorized_party',
    );
    expect(await reasonOf(verify(await sign(key, googleClaims()), 'another-nonce'))).toBe('nonce');
    expect(await reasonOf(verify(await sign(key, googleClaims({ nonce: undefined }))))).toBe(
      'nonce',
    );
  });

  it('refuses an expired token and one from the future, beyond a minute’s skew', async () => {
    const { key, verify } = await setup();
    const expiredAt = NOW - OIDC_CLOCK_SKEW_SECONDS - 1;
    expect(await reasonOf(verify(await sign(key, googleClaims({ exp: expiredAt }))))).toBe(
      'expired',
    );
    // Inside the skew it still passes.
    expect(await reasonOf(verify(await sign(key, googleClaims({ exp: NOW - 1 }))))).toBe(
      'accepted',
    );
    const future = NOW + OIDC_CLOCK_SKEW_SECONDS + 1;
    expect(await reasonOf(verify(await sign(key, googleClaims({ iat: future }))))).toBe(
      'not_yet_valid',
    );
    expect(await reasonOf(verify(await sign(key, googleClaims({ nbf: future }))))).toBe(
      'not_yet_valid',
    );
    expect(await reasonOf(verify(await sign(key, googleClaims({ exp: 'soon' }))))).toBe(
      'malformed',
    );
  });

  it('refuses a bad signature: another key, a tampered payload, no key, and another algorithm', async () => {
    const { key, verify } = await setup();
    const rogue = await signer('k1');
    expect(await reasonOf(verify(await sign(rogue, googleClaims())))).toBe('signature');
    const good = await sign(key, googleClaims());
    const [header = '', , signature = ''] = good.split('.');
    const tampered = `${header}.${part(googleClaims({ sub: 'someone-else' }))}.${signature}`;
    expect(await reasonOf(verify(tampered))).toBe('signature');
    expect(await reasonOf(verify(await sign(key, googleClaims(), { kid: 'unknown' })))).toBe(
      'signature',
    );
    expect(await reasonOf(verify(await sign(key, googleClaims(), { alg: 'none' })))).toBe(
      'algorithm',
    );
    expect(await reasonOf(verify(`${header}.${part(googleClaims())}`))).toBe('malformed');
    expect(await reasonOf(verify('not-a-token'))).toBe('malformed');
  });

  it('says the address is vouched only when the provider says so', async () => {
    const { key, verify } = await setup();
    const vouched = async (overrides: Record<string, unknown>) => {
      const identity = await verify(await sign(key, googleClaims(overrides)));
      return identity.vouched;
    };
    expect(await vouched({ email_verified: false })).toBe(false);
    expect(await vouched({ email_verified: 'true' })).toBe(true);
    expect(await vouched({ email: undefined })).toBe(false);
  });

  it('takes Google’s word only for a mailbox Google runs: gmail.com, or the account’s own Workspace domain', async () => {
    const { key, verify } = await setup();
    const vouched = async (overrides: Record<string, unknown>) => {
      const identity = await verify(await sign(key, googleClaims(overrides)));
      return identity.vouched;
    };
    expect(await vouched({ email: 'Ana@Gmail.com', hd: undefined })).toBe(true);
    expect(await vouched({ email: 'ana@gmail.com', hd: undefined, email_verified: false })).toBe(
      false,
    );
    expect(await vouched({ email: 'ana@example.com', hd: 'Example.com' })).toBe(true);
    // Verified once, at an address another provider may since have given to someone else.
    expect(await vouched({ email: 'ana@example.com', hd: undefined })).toBe(false);
    expect(await vouched({ email: 'ana@example.com', hd: 'other.example' })).toBe(false);
    expect(await vouched({ email: 'ana@notgmail.com', hd: undefined })).toBe(false);
    expect(await vouched({ email: 'ana@gmail.com.example', hd: undefined })).toBe(false);
  });

  it('checks a Microsoft issuer against the token’s own tenant, and names the person by tenant and object', async () => {
    const { key, verify } = await setup(MICROSOFT);
    const claims = (overrides: Record<string, unknown> = {}) => ({
      iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      aud: CLIENT.clientId,
      tid: TENANT,
      oid: 'object-1',
      sub: 'pairwise',
      email: 'ana@contoso.example',
      iat: NOW,
      exp: NOW + 3600,
      nonce: NONCE,
      ...overrides,
    });
    const accepted = await verify(await sign(key, claims({ xms_edov: true })));
    expect(accepted).toMatchObject({ subject: `${TENANT}:object-1`, vouched: true });
    // Without xms_edov (a personal account never has it) the address is not vouched.
    const personal = await verify(await sign(key, claims()));
    expect(personal.vouched).toBe(false);
    // A token naming one tenant but issued by another's issuer is refused.
    const other = '9188040d-6c67-4c5b-b112-36a304b66dad';
    expect(
      await reasonOf(
        verify(await sign(key, claims({ iss: `https://login.microsoftonline.com/${other}/v2.0` }))),
      ),
    ).toBe('issuer');
    expect(await reasonOf(verify(await sign(key, claims({ tid: 'not-a-guid' }))))).toBe('issuer');
    expect(await reasonOf(verify(await sign(key, claims({ oid: undefined }))))).toBe('subject');
  });
});

describe('KeySet (the provider’s keys, cached by Cache-Control)', () => {
  it('fetches the keys once while their Cache-Control lasts, and again after', async () => {
    const { key, keys, calls, verify } = await setup();
    const token = await sign(key, googleClaims());
    await verify(token);
    await verify(token);
    expect(calls).toEqual([GOOGLE.endpoints.keys]);
    await verify(token, NONCE, NOW + 3601);
    expect(calls).toHaveLength(2);
    expect(await keys.key(GOOGLE.endpoints.keys, 'k1', NOW + 3602)).not.toBeNull();
  });

  it('fetches again when a token names a key the cache does not hold: a rotation', async () => {
    const first = await signer('k1');
    const second = await signer('k2');
    let published = [first];
    const { fetcher, calls } = keysEndpoint(
      async () => await Promise.all(published.map(async (one) => await jwk(one))),
    );
    const keys = new KeySet(fetcher);
    const verify = async (token: string) =>
      await verifyIdToken(token, {
        provider: GOOGLE,
        clientId: CLIENT.clientId,
        nonce: NONCE,
        now: NOW,
        keys,
      });
    await verify(await sign(first, googleClaims()));
    published = [first, second];
    await verify(await sign(second, googleClaims()));
    expect(calls).toHaveLength(2);
  });

  it('keeps nothing a reply says not to, and nothing longer than a day', () => {
    expect(cacheSeconds(null)).toBe(0);
    expect(cacheSeconds('no-store')).toBe(0);
    expect(cacheSeconds('no-cache, max-age=600')).toBe(0);
    expect(cacheSeconds('public, max-age=600, must-revalidate')).toBe(600);
    expect(cacheSeconds('max-age=9999999')).toBe(OIDC_JWKS_MAX_AGE_SECONDS);
    expect(cacheSeconds('max-age=soon')).toBe(0);
  });
});

describe('the authorization request and the code exchange', () => {
  it('asks for the code with PKCE S256, state, nonce, and the three scopes', async () => {
    const challenge = await pkceChallenge('verifier-1');
    const url = new URL(
      authorizationUrl(GOOGLE, CLIENT, {
        redirectUri: 'https://app.example/api/auth/oidc/google/callback',
        state: 'state-1',
        nonce: NONCE,
        codeChallenge: challenge,
      }),
    );
    expect(url.origin + url.pathname).toBe(GOOGLE.endpoints.authorization);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: CLIENT.clientId,
      scope: 'openid email profile',
      state: 'state-1',
      nonce: NONCE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    // RFC 7636 §4.2: BASE64URL(SHA256(verifier)), as Node's own hash writes it.
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r7wW1gFWFOEjXk')).toBe(
      'bwWFMyPfdG9qreDhH2lmftFx_dFeLDalzcT1gb_j68g',
    );
  });

  it('trades the code with the verifier and the secret, and keeps only the ID token', async () => {
    const sent: string[] = [];
    const fetcher: Fetcher = async (_url, init) => {
      sent.push(typeof init?.body === 'string' ? init.body : '');
      return await Promise.resolve(
        Response.json({ id_token: 'the.id.token', access_token: 'ignored' }),
      );
    };
    const token = await exchangeCode(
      GOOGLE,
      CLIENT,
      { code: 'code-1', codeVerifier: 'verifier-1', redirectUri: 'https://app.example/cb' },
      fetcher,
    );
    expect(token).toBe('the.id.token');
    const body = new URLSearchParams(sent[0]);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: 'https://app.example/cb',
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
      code_verifier: 'verifier-1',
    });
    expect(
      await reasonOf(
        exchangeCode(GOOGLE, CLIENT, { code: 'x', codeVerifier: 'y', redirectUri: 'z' }, refusing),
      ),
    ).toBe('exchange');
  });
});
