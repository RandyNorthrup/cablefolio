// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { AppEnv } from '../app-env.ts';
import type { MiddlewareHandler } from 'hono';

// Headers for every API response. The SPA document and its assets get their
// headers from public/_headers, which Cloudflare applies at the asset layer.
// JSON responses need no scripts or styles at all, so their CSP is `none`;
// routes that return HTML (the report) set a policy of their own. HSTS is
// repeated here so a browser whose first response from this host is an API
// reply (a bookmarked report, a deep link opened while signed out) pins
// HTTPS from that moment rather than from its first page load.

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    if (!c.res.headers.has(name)) {
      c.res.headers.set(name, value);
    }
  }
};
