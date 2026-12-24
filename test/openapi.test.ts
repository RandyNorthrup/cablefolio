// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import {
  OPENAPI_METHODS,
  type OpenApiDocument,
  openApiDocumentSchema,
} from '../shared/schemas/openapi.ts';
import { APP_VERSION } from '../shared/version.ts';
import { bearerRefused } from '../worker/auth/api-token.ts';
import { PORTAL_REFUSAL } from '../worker/http/portal.ts';
import { app } from '../worker/index.ts';
import { ROUTE_DOCS } from '../worker/openapi/registry.ts';
import { type ApiClient, apiClient, call, login, signInAs, tokenClient } from './helpers.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { Client } from '../shared/schemas/client.ts';
import type { RouteDoc } from '../worker/openapi/route-doc.ts';

// The API reference against the real Worker. The route registry the OpenAPI
// document is built from is held against the routes the Hono app actually
// registers, both ways, so neither can change without the other; the document
// is served to a session and to a token, never to a visitor or a client
// (portal) account; and what it says matches the app.

const DOCUMENT_PATH = '/api/openapi.json';
const PORTAL_PASSWORD = 'cobalt-harbour-phrase-1';
/** The methods a route is documented under; Hono lists middleware as `ALL`. */
const DOCUMENTED_METHODS = new Set(OPENAPI_METHODS.map((method) => method.toUpperCase()));

interface Drift {
  /** Routes an API token can reach that the registry does not document. */
  readonly missing: readonly string[];
  /** Registry entries the app does not answer (or answers only without a token). */
  readonly stale: readonly string[];
}

/** Compare the routes a Hono app registers with a route registry, keyed `METHOD /path`. */
function drift(
  routes: readonly { readonly method: string; readonly path: string }[],
  docs: ReadonlyMap<string, RouteDoc>,
): Drift {
  const reachable = new Set(
    routes
      .filter(
        (route) =>
          DOCUMENTED_METHODS.has(route.method) &&
          route.path.startsWith('/api/') &&
          !bearerRefused(route.method, route.path),
      )
      .map((route) => `${route.method} ${route.path}`),
  );
  return {
    missing: [...reachable].filter((key) => !docs.has(key)).toSorted(),
    stale: [...docs.keys()].filter((key) => !reachable.has(key)).toSorted(),
  };
}

let owner: ApiClient;

beforeAll(async () => {
  owner = apiClient(await login());
});

describe('the route registry', () => {
  it('documents every route an API token can reach', () => {
    const { missing } = drift(app.routes, ROUTE_DOCS);
    expect(missing, 'token-reachable routes with no registry entry').toEqual([]);
  });

  it('documents no route the app does not answer to a token', () => {
    const { stale } = drift(app.routes, ROUTE_DOCS);
    expect(stale, 'registry entries with no token-reachable route').toEqual([]);
  });

  it('reports an undocumented route, a stale entry, and never a route a token is refused', () => {
    const changed = new Hono();
    changed.get('/api/clients', (c) => c.body(null));
    changed.get('/api/undocumented/:id', (c) => c.body(null));
    changed.post('/api/auth/login', (c) => c.body(null));
    changed.get('/api/clients/:id/vault', (c) => c.body(null));
    changed.use('/api/*', async (_c, next) => {
      await next();
    });
    const docs = new Map([...ROUTE_DOCS].filter(([key]) => key.startsWith('GET /api/clients')));
    const { missing, stale } = drift(changed.routes, docs);
    expect(missing).toEqual(['GET /api/undocumented/:id']);
    expect(stale).toContain('GET /api/clients/:id');
    expect(stale).not.toContain('GET /api/clients');
  });

  it('keeps the routes a token is refused out of the registry', () => {
    expect(ROUTE_DOCS.has('GET /api/clients/:id')).toBe(true);
    const refused = [
      'POST /api/auth/login',
      'GET /api/clients/:id/vault',
      'GET /api/users/me/tokens',
      'PUT /api/items/:id/credentials',
      'POST /api/properties/:id/shares',
      'POST /api/users',
      'POST /api/invitations',
    ];
    expect(refused.filter((key) => ROUTE_DOCS.has(key))).toEqual([]);
  });
});

describe('GET /api/openapi.json', () => {
  let document: OpenApiDocument;

  beforeAll(async () => {
    document = z.parse(openApiDocumentSchema, await owner(DOCUMENT_PATH));
  });

  it('answers a session and a read-only token, and the same document to both', async () => {
    const { secret } = await owner<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'reference reader', scope: 'read' } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await tokenClient(secret)(DOCUMENT_PATH);
    expect(viaToken).toEqual(await owner(DOCUMENT_PATH));
  });

  it('refuses a visitor who is not signed in', async () => {
    const response = await call(DOCUMENT_PATH);
    expect(response.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await response.json()).toMatchObject({ error: API_ERROR.UNAUTHENTICATED });
  });

  it('refuses a client (portal) account, which still reads its own client', async () => {
    const { client } = await owner<{ client: Client }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Reference Portal Co' } },
      HTTP_STATUS.CREATED,
    );
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'reference-portal',
          email: '',
          role: 'client',
          password: PORTAL_PASSWORD,
          mustChangePassword: false,
          clientScope: client.id,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = apiClient(await signInAs('reference-portal', PORTAL_PASSWORD));
    await portal(`/api/clients/${client.id}`);
    const { error, message } = await portal<{ error: string; message: string }>(
      DOCUMENT_PATH,
      {},
      HTTP_STATUS.FORBIDDEN,
    );
    expect({ error, message }).toEqual({ error: API_ERROR.FORBIDDEN, message: PORTAL_REFUSAL });
  });

  it('is an OpenAPI 3.1 document of this release', () => {
    expect(document.openapi.startsWith('3.1')).toBe(true);
    expect(document.openapi.startsWith('3.0')).toBe(false);
    expect(document.info.version).toBe(APP_VERSION);
  });

  it('has one operation per registry entry, each with a success reply and the error reply', () => {
    const operations = Object.values(document.paths).flatMap((item) => Object.values(item));
    expect(operations).toHaveLength(ROUTE_DOCS.size);
    const incomplete = operations.filter((operation) => {
      const statuses = Object.keys(operation.responses);
      return !statuses.includes('default') || !statuses.some((status) => status.startsWith('2'));
    });
    expect(incomplete.map((operation) => operation.summary)).toEqual([]);
    expect(Object.keys(document.paths['/api/clients']?.get?.responses ?? {})).toEqual([
      '200',
      'default',
    ]);
  });

  it('writes paths with {braces} and leaves out every route a token is refused', () => {
    const paths = Object.keys(document.paths);
    expect(paths.filter((path) => path.includes(':'))).toEqual([]);
    expect(document.paths['/api/clients/{id}']?.get?.summary).toBeDefined();
    expect(document.paths['/api/clients/:id']).toBeUndefined();
    expect(paths).not.toContain('/api/clients/{id}/vault');
    expect(paths).not.toContain('/api/auth/login');
    const refused = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item)
        .map((method) => method.toUpperCase())
        .filter((method) => bearerRefused(method, path))
        .map((method) => `${method} ${path}`),
    );
    expect(refused).toEqual([]);
  });

  it('asks for no session or token only on the health check', () => {
    const open = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, operation]) => operation.security?.length === 0)
        .map(([method]) => `${method} ${path}`),
    );
    expect(open).toEqual(['get /api/health']);
  });
});
