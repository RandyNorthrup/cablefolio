// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { API_TOKEN_PREFIX, MCP_ENDPOINT } from '../../shared/constants.ts';
import {
  bearerRefused,
  displayPrefix,
  hashApiToken,
  looksLikeApiToken,
  mintApiToken,
  readBearer,
  readScopeAllows,
} from './api-token.ts';

describe('mintApiToken', () => {
  it('makes a pm_ token of 32 base64url bytes, its SHA-256, and a display prefix', async () => {
    const minted = await mintApiToken();
    expect(minted.secret).toMatch(/^pm_[\w-]{43}$/u);
    expect(minted.hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(minted.hash).toBe(await hashApiToken(minted.secret));
    expect(minted.prefix).toBe(minted.secret.slice(0, 8));
    expect(displayPrefix(minted.secret)).toBe(minted.prefix);
    expect(minted.hash).not.toContain(minted.secret.slice(API_TOKEN_PREFIX.length));
    const again = await mintApiToken();
    expect(again.secret).not.toBe(minted.secret);
  });
});

describe('readBearer', () => {
  it('reads a bearer token whatever the case and spacing, and nothing else', () => {
    expect(readBearer('Bearer pm_abc')).toBe('pm_abc');
    expect(readBearer('bearer   pm_abc ')).toBe('pm_abc');
    expect(readBearer('Basic cG06cG0=')).toBeNull();
    expect(readBearer(new Headers().get('Authorization') ?? undefined)).toBeNull();
    expect(readBearer('')).toBeNull();
    expect(readBearer('Bearer')).toBe('');
  });

  it('knows the shape of one of our tokens', () => {
    expect(looksLikeApiToken('pm_x')).toBe(true);
    expect(looksLikeApiToken('pm_')).toBe(false);
    expect(looksLikeApiToken('ghp_x')).toBe(false);
  });
});

describe('bearerRefused', () => {
  it.each([
    '/api/auth/login',
    '/api/auth/login/mfa',
    '/api/auth/logout',
    '/api/auth/session',
    '/api/auth/reset/request',
    '/api/users/me/sessions',
    '/api/users/me/sessions/abc',
    '/api/users/me/password',
    '/api/users/me/mfa',
    '/api/users/me/mfa/setup',
    '/api/users/abc/mfa',
    '/api/users/me/tokens',
    '/api/users/me/tokens/abc',
    '/api/users/abc/tokens',
    '/api/users/abc/tokens/def',
    '/api/items/abc/credentials',
    '/api/properties/abc/access',
    '/api/clients/abc/vault',
    '/api/vault/abc',
    '/api/vault/abc/reveal',
    '/api/credentials/rotate',
    '/api/properties/abc/shares',
    '/api/shares',
    '/api/shares/abc',
    '/api/shares/revoke-all',
    '/api/properties/abc/guests',
    '/api/guest-passes/abc',
    '/api/vault/abc/secret-links',
    '/api/items/abc/secret-links',
    '/api/clients/abc/secret-links',
    '/api/secret-links/abc',
    '/api/clients/abc/credential-requests',
    '/api/credential-requests/abc',
    '/api/credential-requests/abc/submit',
    '/api/credential-requests/abc/accept',
    '/api/organization/billing/checkout',
    '/api/organization/billing/plan',
    '/api/organization/billing/plan/preview',
    '/api/organization/billing/portal',
    '/api/organization/billing/prices',
    '/api/organization/terms',
    '/api/billing/stripe',
  ])('refuses %s, read or written', (path) => {
    expect(bearerRefused('GET', path)).toBe(true);
    expect(bearerRefused('POST', path)).toBe(true);
  });

  it.each([
    '/api/users',
    '/api/users/me',
    '/api/users/me/avatar',
    '/api/users/transfer',
    '/api/users/abc',
    '/api/users/abc/password',
    '/api/users/abc/sessions',
    '/api/invitations',
    '/api/invitations/abc',
    '/api/invitations/abc/resend',
  ])('lets a token read %s and never write it', (path) => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(bearerRefused(method, path)).toBe(false);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(bearerRefused(method, path)).toBe(true);
    }
  });

  it.each([
    '/api/clients',
    '/api/items/abc',
    '/api/items/abc/history',
    '/api/items/abc/credentials-status',
    '/api/properties/abc/access-notes',
    '/api/clients/abc/vault-history',
    '/api/usersomething',
    '/api/invitations-help',
    '/api/webhooks',
    '/api/audit',
    '/api/authors',
    '/api/properties/abc',
    '/api/properties/abc/shared',
    '/api/sharesomething',
    '/api/items/abc/secret-links-help',
    '/api/clients/abc/credential-requests-archive',
    '/api/organization',
    '/api/organization/billings',
    '/api/billings',
  ])('allows %s, read or written', (path) => {
    expect(bearerRefused('GET', path)).toBe(false);
    expect(bearerRefused('POST', path)).toBe(false);
  });
});

describe('readScopeAllows', () => {
  it('lets a read token send the safe methods anywhere', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect({ method, allowed: readScopeAllows(method, '/api/clients') }).toEqual({
        method,
        allowed: true,
      });
    }
  });

  it('lets a read token POST to the MCP endpoint, whose tools only read, and nowhere else', () => {
    expect(readScopeAllows('POST', MCP_ENDPOINT.path)).toBe(true);
    expect(readScopeAllows('POST', '/api/clients')).toBe(false);
    expect(readScopeAllows('POST', `${MCP_ENDPOINT.path}/extra`)).toBe(false);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      expect({ method, allowed: readScopeAllows(method, MCP_ENDPOINT.path) }).toEqual({
        method,
        allowed: false,
      });
    }
  });
});
