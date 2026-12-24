// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ANALYTICS_ORIGIN,
  ANALYTICS_REPORT_ORIGIN,
  FORM_PAGE_PATHS,
  HSTS_VALUE,
  TURNSTILE_ORIGIN,
} from '../constants.ts';

// The headers on every reply the site sends (site/worker/index.ts). Pages get
// a CSP as strict as the app's (public/_headers): scripts from this origin
// and the one inline theme script by its hash, styles from this origin only,
// no frames of anyone else's, and nobody may frame the site. Two
// third-party origins are added only where they are used and configured:
// Turnstile's on the two form pages when a site key is set, and Web
// Analytics' when a beacon token is set. JSON replies need nothing, so
// their policy is `default-src 'none'`.

export interface PagePolicy {
  /** The page's path, which says whether it carries a form. */
  readonly path: string;
  /** `'sha256-…'` of the inline theme script (site/theme-boot.ts). */
  readonly bootHash: string;
  readonly turnstile: boolean;
  readonly analytics: boolean;
}

/** The Content-Security-Policy for one page. */
export function pageCsp(policy: PagePolicy): string {
  const form = policy.turnstile && FORM_PAGE_PATHS.includes(policy.path);
  const scripts = ["'self'", policy.bootHash];
  const connect = ["'self'"];
  if (form) {
    scripts.push(TURNSTILE_ORIGIN);
  }
  if (policy.analytics) {
    scripts.push(ANALYTICS_ORIGIN);
    connect.push(ANALYTICS_REPORT_ORIGIN);
  }
  return [
    "default-src 'self'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connect.join(' ')}`,
    `frame-src ${form ? TURNSTILE_ORIGIN : "'none'"}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** What every reply carries, page or JSON. */
export const COMMON_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  // The origin, never the path, and only over https: enough for Turnstile to
  // know the page it runs on, nothing about what a visitor was reading.
  'Referrer-Policy': 'strict-origin',
  'Strict-Transport-Security': HSTS_VALUE,
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** The JSON API's own policy, on top of the common headers. */
export const API_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** A copy of `response` with `headers` set over its own. */
export function withHeaders(
  response: Response,
  headers: Readonly<Record<string, string>>,
): Response {
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) {
    copy.headers.set(name, value);
  }
  return copy;
}
