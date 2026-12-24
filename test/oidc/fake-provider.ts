// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from '../../worker/crypto/base64url.ts';
import { type CodeInstruction, TEST_OIDC_CLIENTS } from '../fixtures.ts';

// The OIDC test double: Google's and Microsoft's token and keys endpoints,
// answered in Node on the test Worker's outbound service
// (test/fake-outbound.ts), so a provider sign-in runs end to end through the
// real Worker without the network. It signs real RS256 ID tokens with a key
// pair it makes with WebCrypto, and publishes that key's public half; a second
// key with the same `kid` is never published, for a token whose signature must
// fail.
//
// The browser's half of a sign-in (the provider's own page) never happens in a
// test, so the authorization code is the test's instruction: base64url JSON
// naming the claims the ID token is to carry, which key signs it, and the PKCE
// challenge the start sent, which the token endpoint holds against the verifier
// the Worker presents, as a provider does. The registration the test Worker is
// lent is below; a token request with any other is refused.

const TEST_KEY_ID = 'oidc-test-key-1';

const RSA = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
} as const;

type Provider = keyof typeof TEST_OIDC_CLIENTS;
/** A WebCrypto key, named so in both Node's and workerd's types. */
type Key = Parameters<typeof crypto.subtle.sign>[1];
/** A key pair as WebCrypto makes one. */
interface KeyPair {
  readonly publicKey: Key;
  readonly privateKey: Key;
}

const TOKEN_PATHS = new Map<string, Provider>([
  ['oauth2.googleapis.com/token', 'google'],
  ['login.microsoftonline.com/common/oauth2/v2.0/token', 'microsoft'],
] as const);
const KEYS_PATHS = new Set([
  'www.googleapis.com/oauth2/v3/certs',
  'login.microsoftonline.com/common/discovery/v2.0/keys',
]);
/** The hosts the double answers for. */
export const OIDC_HOSTS = new Set([
  'oauth2.googleapis.com',
  'www.googleapis.com',
  'login.microsoftonline.com',
]);

let keyPairs: Promise<{ published: KeyPair; rogue: KeyPair }> | null = null;

async function makeKeys(): Promise<{ published: KeyPair; rogue: KeyPair }> {
  const make = async () =>
    (await crypto.subtle.generateKey(RSA, true, ['sign', 'verify'])) as KeyPair;
  return { published: await make(), rogue: await make() };
}

/** The two key pairs, made once per test run. */
async function keys(): Promise<{ published: KeyPair; rogue: KeyPair }> {
  keyPairs ??= makeKeys();
  return await keyPairs;
}

async function sign(pair: KeyPair, claims: Readonly<Record<string, unknown>>): Promise<string> {
  const part = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const signed = `${part({ alg: 'RS256', typ: 'JWT', kid: TEST_KEY_ID })}.${part(claims)}`;
  const signature = await crypto.subtle.sign(
    RSA,
    pair.privateKey,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${base64UrlEncode(new Uint8Array(signature))}`;
}

function refusal(error: string): Response {
  return Response.json({ error }, { status: HTTP_STATUS.BAD_REQUEST });
}

async function tokenEndpoint(request: Request, provider: Provider): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const client = TEST_OIDC_CLIENTS[provider];
  if (
    form.get('client_id') !== client.clientId ||
    form.get('client_secret') !== client.clientSecret
  ) {
    return refusal('invalid_client');
  }
  if (form.get('grant_type') !== 'authorization_code') {
    return refusal('unsupported_grant_type');
  }
  let instruction: CodeInstruction;
  try {
    instruction = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(form.get('code') ?? '')),
    ) as CodeInstruction;
  } catch {
    return refusal('invalid_grant');
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(form.get('code_verifier') ?? ''),
  );
  if (base64UrlEncode(new Uint8Array(digest)) !== instruction.challenge) {
    return refusal('invalid_grant');
  }
  const pairs = await keys();
  const idToken = await sign(
    instruction.signer === 'published' ? pairs.published : pairs.rogue,
    instruction.claims,
  );
  return Response.json({ id_token: idToken, access_token: 'never-read', token_type: 'Bearer' });
}

async function keysEndpoint(): Promise<Response> {
  const { published } = await keys();
  const exported: unknown = await crypto.subtle.exportKey('jwk', published.publicKey);
  const jwk = exported as Record<string, unknown>;
  return Response.json(
    { keys: [{ ...jwk, kid: TEST_KEY_ID, use: 'sig', alg: 'RS256' }] },
    { headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
}

export async function fakeProvider(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const where = `${url.hostname}${url.pathname}`;
  const provider = TOKEN_PATHS.get(where);
  if (provider !== undefined && request.method === 'POST') {
    return await tokenEndpoint(request, provider);
  }
  if (KEYS_PATHS.has(where) && request.method === 'GET') {
    return await keysEndpoint();
  }
  return new Response('no such endpoint', { status: HTTP_STATUS.NOT_FOUND });
}
