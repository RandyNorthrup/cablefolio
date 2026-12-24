// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { type BuiltOpenApiDocument, buildOpenApiDocument } from '../openapi/document.ts';
import { ROUTE_DOCS, SHARED_SCHEMAS } from '../openapi/registry.ts';
import type { AppEnv } from '../app-env.ts';

// The API reference: the OpenAPI 3.1 document of every route an API token may
// call. Mounted below `requireSession`, so it answers a signed-in account or a
// token (a read token is enough: it is a GET), and a client (portal) account is
// refused by the portal allowlist like any route it does not name.

export const openApiRoutes = new Hono<AppEnv>();

/**
 * The document never changes while an isolate lives (the deployment's name is
 * one of its vars), so it is built once, on first request.
 */
let built: BuiltOpenApiDocument | null = null;

function openApiDocument(appName: string): BuiltOpenApiDocument {
  built ??= buildOpenApiDocument(ROUTE_DOCS, SHARED_SCHEMAS, appName);
  return built;
}

openApiRoutes.get('/openapi.json', (c) => c.json(openApiDocument(c.env.APP_NAME)));
