// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  API_TOKEN_BYTES,
  API_TOKEN_DISPLAY_LENGTH,
  API_TOKEN_PREFIX,
  BEARER_SCHEME,
  MCP_ENDPOINT,
} from '../../shared/constants.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { mintSecret, type MintedSecret } from '../crypto/secret.ts';

// Personal API tokens: what a token looks like, how one is read off a
// request, and which routes never take one. The secret is `pm_` and 32
// random bytes in base64url; the database keeps its SHA-256 and the first
// characters for display (worker/db/api-tokens.ts), and the middleware
// (worker/http/middleware.ts) does the lookup.

/** The secret, its digest, and its display prefix (worker/crypto/secret.ts). */
export type MintedToken = MintedSecret;

export async function mintApiToken(): Promise<MintedToken> {
  return await mintSecret({
    bytes: API_TOKEN_BYTES,
    displayLength: API_TOKEN_DISPLAY_LENGTH,
    label: API_TOKEN_PREFIX,
  });
}

/** What a list shows of a secret: its first characters. */
export function displayPrefix(secret: string): string {
  return secret.slice(0, API_TOKEN_DISPLAY_LENGTH);
}

/** The hash a stored token is looked up by. */
export async function hashApiToken(secret: string): Promise<string> {
  return await sha256Hex(secret);
}

/**
 * The token in an Authorization header, or null when the header is absent
 * or not a bearer. A bearer that is not one of ours is still returned, so
 * the caller can refuse it (and count the failure) rather than fall back
 * to the cookie.
 */
export function readBearer(header: string | undefined): string | null {
  if (header === undefined) {
    return null;
  }
  const [scheme, ...rest] = header.trim().split(/\s+/u);
  if (scheme?.toLowerCase() !== BEARER_SCHEME.toLowerCase()) {
    return null;
  }
  return rest.join(' ');
}

/** The methods that change nothing: a read token's, and the ones CSRF never checks. */
export const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * What a read token may send: the safe methods, and a POST to the MCP endpoint.
 * MCP carries every message as a POST, and every tool it offers reads: each one
 * is answered by GETs of the routes below, made with the same token, so the
 * read scope still holds on every row it reaches.
 */
export function readScopeAllows(method: string, pathname: string): boolean {
  return SAFE_METHODS.has(method) || (method === 'POST' && pathname === MCP_ENDPOINT.path);
}

/**
 * The challenge a refused bearer is answered with (RFC 6750 §3), so a client
 * such as an MCP host knows the token, not the route, was the problem.
 */
export const INVALID_TOKEN_CHALLENGE = `${BEARER_SCHEME} error="invalid_token"`;

/** Whether a string has the shape of one of our tokens (prefix and a body). */
export function looksLikeApiToken(secret: string): boolean {
  return secret.startsWith(API_TOKEN_PREFIX) && secret.length > API_TOKEN_PREFIX.length;
}

/**
 * Routes a token never opens, whatever its scope: signing in and out, the
 * account's own sessions and password, the second factor, device credentials,
 * property access codes, and the client vault (whose plaintext never travels on
 * a token), the tokens themselves (a token cannot mint or revoke tokens), and
 * the read-only share links (a token cannot open a property to the anonymous
 * internet either, for the same reason), and the credential exchange: one-time
 * links to a stored login and the requests a client answers with one; the
 * backup destinations, which hold a bucket's secret and the passphrase and
 * would send every record somewhere new; a person's own digest subscription,
 * which mails them; and the import review queue. One list, applied in one
 * middleware, tested route by route.
 */
const BEARER_REFUSED_PATHS: readonly RegExp[] = [
  /^\/api\/auth(?:\/|$)/u,
  /^\/api\/users\/me\/sessions(?:\/|$)/u,
  /^\/api\/users\/me\/password$/u,
  /^\/api\/users\/me\/mfa(?:\/|$)/u,
  // A person's own sign-in methods and their place in each organization: linked
  // Google and Microsoft sign-ins, confirming an address, the organization
  // switch and leaving one (a token acts in the one organization it was made
  // in), and how the organization signs people in.
  /^\/api\/users\/me\/identities(?:\/|$)/u,
  /^\/api\/users\/me\/email(?:\/|$)/u,
  /^\/api\/users\/me\/organizations(?:\/|$)/u,
  /^\/api\/organization\/sign-in$/u,
  /^\/api\/organization\/preferences$/u,
  // Agreeing to the service's terms: a person does it, for their organization.
  /^\/api\/organization\/terms$/u,
  // Per-organization envelope encryption keys, full archive export, deletion
  // scheduling, support grants, and operator administration.
  /^\/api\/organization\/keys(?:\/|$)/u,
  /^\/api\/organization\/export(?:\.zip)?$/u,
  /^\/api\/organization\/deletion$/u,
  /^\/api\/organization\/support-grants(?:\/|$)/u,
  /^\/api\/platform(?:\/|$)/u,
  // Paying: Checkout and the Billing Portal are a signed-in manager's, in their
  // browser; and Stripe's webhook, which reads no token.
  /^\/api\/organization\/billing(?:\/|$)/u,
  /^\/api\/billing(?:\/|$)/u,
  /^\/api\/users\/[^/]+\/mfa$/u,
  /^\/api\/users\/[^/]+\/tokens(?:\/|$)/u,
  /^\/api\/items\/[^/]+\/credentials$/u,
  /^\/api\/properties\/[^/]+\/access$/u,
  /^\/api\/clients\/[^/]+\/vault$/u,
  /^\/api\/vault(?:\/|$)/u,
  /^\/api\/credentials\/rotate$/u,
  /^\/api\/properties\/[^/]+\/shares$/u,
  /^\/api\/shares(?:\/|$)/u,
  /^\/api\/properties\/[^/]+\/guests$/u,
  /^\/api\/guest-passes(?:\/|$)/u,
  /^\/api\/(?:clients|items)\/[^/]+\/secret-links$/u,
  /^\/api\/secret-links(?:\/|$)/u,
  /^\/api\/clients\/[^/]+\/credential-requests$/u,
  /^\/api\/credential-requests(?:\/|$)/u,
  /^\/api\/backups(?:\/|$)/u,
  /^\/api\/users\/me\/digest$/u,
  // The import review queue: a migration carries passwords, and a decision
  // verifies records in a person's name.
  /^\/api\/imports(?:\/|$)/u,
  /^\/api\/clients\/[^/]+\/imports$/u,
];

/**
 * Routes a token may read and never write, whatever its scope: the accounts
 * and the invitations. A token that could change them would administer the
 * organization with no password and no second factor: make itself an owner's
 * account, set someone's password, or hand the ownership over.
 */
const BEARER_READ_ONLY_PATHS: readonly RegExp[] = [
  /^\/api\/users(?:\/|$)/u,
  /^\/api\/invitations(?:\/|$)/u,
];

/** Whether a token is turned away from a route: its path, or a write to a path it may only read. */
export function bearerRefused(method: string, pathname: string): boolean {
  const refused = SAFE_METHODS.has(method)
    ? BEARER_REFUSED_PATHS
    : [...BEARER_REFUSED_PATHS, ...BEARER_READ_ONLY_PATHS];
  return refused.some((pattern) => pattern.test(pathname));
}
