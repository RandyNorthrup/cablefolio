// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The SPA document's headers are not set by the Worker but by Cloudflare's
// asset layer from public/_headers (worker/http/security-headers.ts sets the
// API's). This reads that file as the asset layer does and pins the browser
// features the document may use: the camera for photos and scanning, and
// geolocation for where a photo was taken, both for this origin alone, and the
// microphone for nobody. `geolocation=()` once switched the photo position off
// without a sound: the browser refuses the ask, and the app records "Location
// not recorded".

const HEADERS_FILE = path.join(import.meta.dirname, '..', 'public', '_headers');

/** The headers one path pattern of a `_headers` file sets, by name. */
function headersFor(pattern: string): Map<string, string> {
  const headers = new Map<string, string>();
  let inside = false;
  for (const line of readFileSync(HEADERS_FILE, 'utf8').split(/\r?\n/u)) {
    if (line.trim() === '' || line.startsWith('#')) {
      continue;
    }
    if (!/^\s/u.test(line)) {
      inside = line.trim() === pattern;
      continue;
    }
    const separator = line.indexOf(':');
    if (inside && separator !== -1) {
      headers.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    }
  }
  return headers;
}

/** A Permissions-Policy value as feature → allowlist. */
function features(policy: string): Map<string, string> {
  return new Map(
    policy.split(',').map((directive) => {
      const [feature = '', allow = ''] = directive.trim().split('=');
      return [feature, allow];
    }),
  );
}

describe('public/_headers', () => {
  it('lets the document use the camera and the location for this origin, and the microphone never', () => {
    const policy = features(headersFor('/*').get('Permissions-Policy') ?? '');
    expect(policy.get('camera')).toBe('(self)');
    expect(policy.get('geolocation')).toBe('(self)');
    expect(policy.get('microphone')).toBe('()');
    // Nothing else is granted by accident.
    expect([...policy.keys()].toSorted()).toEqual(['camera', 'geolocation', 'microphone']);
  });

  it('reads only the pattern asked for', () => {
    expect(headersFor('/sw.mjs').get('Cache-Control')).toBe('no-cache');
    expect(headersFor('/sw.mjs').has('Permissions-Policy')).toBe(false);
  });
});
