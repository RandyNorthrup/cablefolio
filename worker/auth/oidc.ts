// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  OIDC_CLOCK_SKEW_SECONDS,
  OIDC_FETCH_TIMEOUT_MS,
  OIDC_ID_TOKEN_MAX_LENGTH,
  OIDC_JWKS_MAX_AGE_SECONDS,
  OIDC_RANDOM_BYTES,
} from '../../shared/constants.ts';
import { emailDomain } from '../../shared/disposable-domains.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';
import type { OidcProvider } from '../../shared/schemas/identity.ts';
import type { OidcClient } from '../env.ts';

// Google and Microsoft sign-in, the OpenID Connect half: the providers'
// endpoints and rules, PKCE, the authorization URL, the code exchange, the
// providers' signing keys, and the ID token's checks. Nothing here reads a
// request or the database: the routes (worker/routes/oidc.ts) hand in the
// provider, the registration, and the `fetch` to reach it with, so the node
// tests drive every check with a key pair of their own and the worker tests
// with the OIDC test double (test/oidc/fake-provider.ts).
//
// The ID token is the only thing kept from the exchange; the access token is
// dropped unread. Its checks, in order: the RS256 signature against the
// provider's published key named by `kid` (WebCrypto; the keys are cached as
// long as their Cache-Control says, up to a day, and fetched again when a
// token names a key the cache does not have, which is how a rotation shows),
// then `iss`, `aud` (and `azp` where present), `exp`, `iat`, and `nbf` with
// a minute's skew, and the `nonce` the sign-in started with.

/** Where a provider is reached. */
export interface OidcEndpoints {
  readonly authorization: string;
  readonly token: string;
  readonly keys: string;
}

/** The claims this app reads from an ID token; everything else is ignored. */
export interface IdTokenClaims {
  readonly iss?: unknown;
  readonly aud?: unknown;
  readonly azp?: unknown;
  readonly exp?: unknown;
  readonly iat?: unknown;
  readonly nbf?: unknown;
  readonly nonce?: unknown;
  readonly sub?: unknown;
  readonly email?: unknown;
  readonly email_verified?: unknown;
  /** Google: the Workspace domain the account belongs to; absent for a personal account. */
  readonly hd?: unknown;
  readonly name?: unknown;
  readonly oid?: unknown;
  readonly tid?: unknown;
  readonly xms_edov?: unknown;
}

/** One provider: its endpoints and how its tokens are read. */
export interface ProviderDefinition {
  readonly id: OidcProvider;
  readonly endpoints: OidcEndpoints;
  /** The issuers a token may name, given its own claims (Microsoft's depends on its `tid`). */
  readonly issuers: (claims: IdTokenClaims) => readonly string[];
  /** The account's stable id at the provider, or null when the token has none. */
  readonly subject: (claims: IdTokenClaims) => string | null;
  /** Whether the provider vouches that the person controls the token's address. */
  readonly vouches: (claims: IdTokenClaims) => boolean;
  /** What the authorization request adds for this provider. */
  readonly extraParameters: Readonly<Record<string, string>>;
}

/** A tenant id or an object id: a GUID. */
const GUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
/** The domain of a personal Google mailbox. */
const GMAIL_DOMAIN = 'gmail.com';
const MICROSOFT_HOST = 'https://login.microsoftonline.com';
/** What a provider writes for "true" in a claim it sometimes sends as text. */
const TRUE_WORDS = new Set<unknown>([true, 'true']);
const RSA_SIGNATURE = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;
/** A JWT is a header, a payload, and a signature. */
const JWT_PARTS = 3;
const DECIMAL = 10;

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export const GOOGLE: ProviderDefinition = {
  id: 'google',
  endpoints: {
    authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  // Google documents both spellings of its issuer.
  issuers: () => ['https://accounts.google.com', 'accounts.google.com'],
  subject: (claims) => text(claims.sub),
  // `email_verified` alone says the person once opened a mail at the address.
  // Google answers for who holds it now only where it runs the mailbox: a
  // gmail.com address, or one in the account's own Workspace domain (`hd`).
  vouches: (claims) => {
    const domain = emailDomain(text(claims.email) ?? '');
    const hosted = text(claims.hd)?.toLowerCase();
    return TRUE_WORDS.has(claims.email_verified) && (domain === GMAIL_DOMAIN || domain === hosted);
  },
  extraParameters: { prompt: 'select_account' },
};

/**
 * Microsoft identity platform v2.0, multi-tenant (`common`: work accounts of
 * any Entra tenant and personal accounts). The issuer is the token's own
 * tenant's, so it is checked against the token's `tid`; the person is their
 * `oid` within that tenant. `xms_edov` (an optional claim the registration
 * asks for) says the address's domain is verified in the tenant; a personal
 * account never carries it, so it never links by address alone.
 */
export const MICROSOFT: ProviderDefinition = {
  id: 'microsoft',
  endpoints: {
    authorization: `${MICROSOFT_HOST}/common/oauth2/v2.0/authorize`,
    token: `${MICROSOFT_HOST}/common/oauth2/v2.0/token`,
    keys: `${MICROSOFT_HOST}/common/discovery/v2.0/keys`,
  },
  issuers: (claims) => {
    const tenant = text(claims.tid);
    return tenant !== null && GUID.test(tenant) ? [`${MICROSOFT_HOST}/${tenant}/v2.0`] : [];
  },
  subject: (claims) => {
    const tenant = text(claims.tid);
    const object = text(claims.oid);
    return tenant === null || object === null ? null : `${tenant}:${object}`;
  },
  vouches: (claims) => TRUE_WORDS.has(claims.xms_edov),
  extraParameters: { prompt: 'select_account', response_mode: 'query' },
};

export const PROVIDER_DEFINITIONS: Readonly<Record<OidcProvider, ProviderDefinition>> = {
  google: GOOGLE,
  microsoft: MICROSOFT,
};

/** What `fetch` the provider is reached with: the global one, or a test's. */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** Why a sign-in was refused, for the audit row; the person is told less. */
export type RejectionReason =
  | 'malformed'
  | 'algorithm'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'authorized_party'
  | 'expired'
  | 'not_yet_valid'
  | 'nonce'
  | 'subject'
  | 'exchange';

export class OidcRejection extends Error {
  override readonly name = 'OidcRejection';
  constructor(readonly reason: RejectionReason) {
    super(`ID token refused: ${reason}`);
  }
}

/** Fresh random text for `state`, `nonce`, and the PKCE verifier. */
export function randomValue(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(OIDC_RANDOM_BYTES)));
}

/** The S256 challenge of a PKCE verifier (RFC 7636 §4.2). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export interface AuthorizationRequest {
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
}

/** Where the browser is sent to sign in at the provider. */
export function authorizationUrl(
  provider: ProviderDefinition,
  client: OidcClient,
  request: AuthorizationRequest,
): string {
  const url = new URL(provider.endpoints.authorization);
  const parameters: Record<string, string> = {
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: request.redirectUri,
    scope: 'openid email profile',
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: 'S256',
    ...provider.extraParameters,
  };
  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }
  return url.toString();
}

export interface CodeExchange {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}

/** A fetch that gives up after OIDC_FETCH_TIMEOUT_MS. */
async function timedFetch(fetcher: Fetcher, url: string, init: RequestInit): Promise<Response> {
  return await fetcher(url, { ...init, signal: AbortSignal.timeout(OIDC_FETCH_TIMEOUT_MS) });
}

/**
 * Trade the authorization code for the ID token at the provider's token
 * endpoint, proving the verifier and the client secret. A refusal or a reply
 * without an ID token is a rejection; the access token is never read.
 */
export async function exchangeCode(
  provider: ProviderDefinition,
  client: OidcClient,
  exchange: CodeExchange,
  fetcher: Fetcher,
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: exchange.code,
    redirect_uri: exchange.redirectUri,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    code_verifier: exchange.codeVerifier,
  });
  const response = await timedFetch(fetcher, provider.endpoints.token, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new OidcRejection('exchange');
  }
  const reply: unknown = await response.json();
  const idToken =
    typeof reply === 'object' && reply !== null && 'id_token' in reply ? reply.id_token : null;
  if (typeof idToken !== 'string' || idToken === '') {
    throw new OidcRejection('exchange');
  }
  return idToken;
}

/** How long a reply's Cache-Control lets it be kept, in seconds; 0 when it may not be. */
export function cacheSeconds(header: string | null): number {
  if (header === null) {
    return 0;
  }
  const directives = header
    .toLowerCase()
    .split(',')
    .map((part) => part.trim());
  if (directives.some((part) => part === 'no-store' || part === 'no-cache')) {
    return 0;
  }
  const maxAge = directives.find((part) => part.startsWith('max-age='));
  const seconds = Number.parseInt(maxAge?.slice('max-age='.length) ?? '', DECIMAL);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, OIDC_JWKS_MAX_AGE_SECONDS) : 0;
}

interface CachedKeys {
  readonly keys: ReadonlyMap<string, JsonWebKey>;
  /** Unix seconds after which the set is fetched again. */
  readonly until: number;
}

/**
 * A provider's signing keys by `kid`, fetched from its keys endpoint and kept
 * as long as the reply's Cache-Control allows. One per isolate serves every
 * request (`providerKeys` below); a test makes its own with its own fetch.
 */
export class KeySet {
  readonly #cache = new Map<string, CachedKeys>();

  constructor(private readonly fetcher: Fetcher) {}

  async #fetch(url: string, now: number): Promise<CachedKeys> {
    const response = await timedFetch(this.fetcher, url, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new OidcRejection('signature');
    }
    const reply: unknown = await response.json();
    const listed =
      typeof reply === 'object' && reply !== null && 'keys' in reply && Array.isArray(reply.keys)
        ? (reply.keys as unknown[])
        : [];
    const keys = new Map<string, JsonWebKey>();
    for (const entry of listed) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const jwk = entry as JsonWebKey & { readonly kid?: unknown };
      if (jwk.kty === 'RSA' && typeof jwk.kid === 'string' && jwk.n !== undefined) {
        keys.set(jwk.kid, { kty: 'RSA', n: jwk.n, e: jwk.e ?? '', alg: 'RS256', ext: true });
      }
    }
    const cached = { keys, until: now + cacheSeconds(response.headers.get('Cache-Control')) };
    this.#cache.set(url, cached);
    return cached;
  }

  /** The key `kid` names at `url`; fetched again once when the cached set lacks it. Null when none does. */
  async key(url: string, kid: string, now: number): Promise<CryptoKey | null> {
    const held = this.#cache.get(url);
    let set = held !== undefined && held.until > now ? held : await this.#fetch(url, now);
    if (!set.keys.has(kid) && set === held) {
      set = await this.#fetch(url, now);
    }
    const jwk = set.keys.get(kid);
    return jwk === undefined
      ? null
      : await crypto.subtle.importKey('jwk', jwk, RSA_SIGNATURE, false, ['verify']);
  }
}

/** The keys every request of this isolate shares, fetched with the global fetch. */
export const providerKeys = new KeySet(async (input, init) => await fetch(input, init));

function decodeJson(part: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
  } catch {
    throw new OidcRejection('malformed');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new OidcRejection('malformed');
  }
  return parsed as Record<string, unknown>;
}

function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface TokenExpectations {
  readonly provider: ProviderDefinition;
  readonly clientId: string;
  readonly nonce: string;
  readonly now: number;
  readonly keys: KeySet;
}

/** Who an accepted ID token says the person is. */
export interface VerifiedIdentity {
  readonly subject: string;
  /** The address, case-folded; '' when the token carries none. */
  readonly email: string;
  /** The provider vouches that the person controls `email`. */
  readonly vouched: boolean;
  readonly name: string;
}

function assertAudience(claims: IdTokenClaims, clientId: string): void {
  const audiences = Array.isArray(claims.aud) ? (claims.aud as unknown[]) : [claims.aud];
  if (!audiences.includes(clientId)) {
    throw new OidcRejection('audience');
  }
  // A token for several audiences must say it was issued to us (OIDC Core §3.1.3.7).
  const azp = claims.azp;
  if ((azp !== undefined && azp !== clientId) || (audiences.length > 1 && azp === undefined)) {
    throw new OidcRejection('authorized_party');
  }
}

function assertTimes(claims: IdTokenClaims, now: number): void {
  const expires = seconds(claims.exp);
  const issued = seconds(claims.iat);
  if (expires === null || issued === null) {
    throw new OidcRejection('malformed');
  }
  if (expires + OIDC_CLOCK_SKEW_SECONDS <= now) {
    throw new OidcRejection('expired');
  }
  const notBefore = seconds(claims.nbf);
  if (
    issued - OIDC_CLOCK_SKEW_SECONDS > now ||
    (notBefore !== null && notBefore - OIDC_CLOCK_SKEW_SECONDS > now)
  ) {
    throw new OidcRejection('not_yet_valid');
  }
}

/**
 * Check an ID token and say who it names, or throw an OidcRejection naming
 * the first check it failed. The signature is checked before any claim is
 * believed.
 */
export async function verifyIdToken(
  token: string,
  expected: TokenExpectations,
): Promise<VerifiedIdentity> {
  if (token.length > OIDC_ID_TOKEN_MAX_LENGTH) {
    throw new OidcRejection('malformed');
  }
  const parts = token.split('.');
  const [headerPart = '', payloadPart = '', signaturePart = ''] = parts;
  if (parts.length !== JWT_PARTS || signaturePart === '') {
    throw new OidcRejection('malformed');
  }
  const header = decodeJson(headerPart);
  if (header['alg'] !== 'RS256') {
    throw new OidcRejection('algorithm');
  }
  const kid = text(header['kid']);
  const key =
    kid === null
      ? null
      : await expected.keys.key(expected.provider.endpoints.keys, kid, expected.now);
  let signature: Uint8Array;
  try {
    signature = base64UrlDecode(signaturePart);
  } catch {
    throw new OidcRejection('malformed');
  }
  const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  if (key === null || !(await crypto.subtle.verify(RSA_SIGNATURE, key, signature, signed))) {
    throw new OidcRejection('signature');
  }
  const claims: IdTokenClaims = decodeJson(payloadPart);
  if (typeof claims.iss !== 'string' || !expected.provider.issuers(claims).includes(claims.iss)) {
    throw new OidcRejection('issuer');
  }
  assertAudience(claims, expected.clientId);
  assertTimes(claims, expected.now);
  if (claims.nonce !== expected.nonce) {
    throw new OidcRejection('nonce');
  }
  const subject = expected.provider.subject(claims);
  if (subject === null) {
    throw new OidcRejection('subject');
  }
  const email = text(claims.email)?.trim().toLowerCase() ?? '';
  return {
    subject,
    email,
    vouched: email !== '' && expected.provider.vouches(claims),
    name: text(claims.name) ?? '',
  };
}
