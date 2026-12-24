// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, TAG_PATH_PREFIX } from '../shared/constants.ts';
import { tagHref } from '../shared/navigation.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, type Site } from './site.ts';

// Public QR / NFC tag landing page:
//   - Signed-in scans redirect (302) directly to the canonical record page.
//   - Signed-out scans land on a branded, script-free, noindex/no-store page
//     naming the tag kind, short reference code, managing company (if set),
//     configured APP_NAME, and sign-in return link — never leaking node data,
//     secrets, or whether the UUID exists (zero enumeration oracle).
//   - Malformed segments or non-UUID IDs return a script-free 404.

const SECRET_DEVICE_NAME = 'Top-Secret-Vault-Core-Switch-991';
const SECRET_COMPANY = 'Northwind Cabling LLC';
let cookie = '';
let api: ApiClient;
let site: Site;

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Private Medical Group', property: 'Restricted Clinic' });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { name: SECRET_DEVICE_NAME, serial: 'SN-PRIVATE-888', ipAddress: '10.99.88.7' },
  });
  await api('/api/report-settings', {
    method: 'PUT',
    json: { company: SECRET_COMPANY, cover: '', footer: '', sections: {} },
  });
});

describe('GET /share/tag/:segment/:id', () => {
  it('renders a branded, script-free, zero-leak landing page when scanned signed out', async () => {
    const path = tagHref('item', site.item);
    expect(path).toBe(`${TAG_PATH_PREFIX}/items/${site.item}`);

    const response = await call(path);
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");

    const html = await response.text();
    expect(html).toContain('Equipment tag');
    expect(html).toContain(env.APP_NAME);
    expect(html).toContain(SECRET_COMPANY);
    expect(html).toContain(`TAG-${site.item.slice(0, 8).toUpperCase()}`);
    expect(html).toContain(`/login?next=${encodeURIComponent(`/items/${site.item}`)}`);
    expect(html).toContain('/privacy');
    expect(html).toContain('/accessibility');
    expect(html).not.toContain('<script');

    // Zero private client/node details ever leave on an unauthenticated scan.
    expect(html).not.toContain(SECRET_DEVICE_NAME);
    expect(html).not.toContain('Private Medical Group');
    expect(html).not.toContain('Restricted Clinic');
    expect(html).not.toContain('SN-PRIVATE-888');
    expect(html).not.toContain('10.99.88.7');
  });

  it('gives an unissued UUID the same 200 landing page so tags cannot be enumerated', async () => {
    const ghost = crypto.randomUUID();
    const response = await call(tagHref('rack', ghost));
    expect(response.status).toBe(HTTP_STATUS.OK);
    const html = await response.text();
    expect(html).toContain('Rack tag');
    expect(html).toContain(`TAG-${ghost.slice(0, 8).toUpperCase()}`);
  });

  it('redirects a signed-in visitor straight to the live record page', async () => {
    const response = await call(tagHref('item', site.item), { cookie, redirect: 'manual' });
    expect(response.status).toBe(HTTP_STATUS.FOUND);
    expect(response.headers.get('location')).toBe(`/items/${site.item}`);
  });

  it('returns a script-free 404 for unknown segments or non-UUID ids', async () => {
    const badSegment = await call(`${TAG_PATH_PREFIX}/widgets/${site.item}`);
    expect(badSegment.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(badSegment.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const badId = await call(`${TAG_PATH_PREFIX}/items/not-a-uuid`);
    expect(badId.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await badId.text()).toContain('Tag not recognized');
  });
});
