// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { themeBootHash } from '../theme-boot.ts';
import { get, SITE_URL } from './helpers.ts';

// Pages, twins, and assets as the site Worker serves them from the built
// files (here a fixture of them): the www redirect, the security headers and
// CSP on every reply, and the per-deployment values written into a page.

describe('the site Worker serving pages', () => {
  it('redirects www to the same path and query on the apex, permanently', async () => {
    const response = await get('https://www.cablefolio.com/pricing/?plan=pro', {
      redirect: 'manual',
    });
    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('https://cablefolio.com/pricing/?plan=pro');
    const apex = await get(`${SITE_URL}/`, { redirect: 'manual' });
    expect(apex.status).toBe(200);
  });

  it('serves a page with the strict CSP, its inline script allowed by hash alone', async () => {
    const response = await get(`${SITE_URL}/`);
    expect(response.status).toBe(200);
    const csp = response.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain(`script-src 'self' ${await themeBootHash()}`);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('challenges.cloudflare.com');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(response.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('strict-origin');
  });

  it('removes the Turnstile script from a form page when no site key is set', async () => {
    const response = await get(`${SITE_URL}/early-access/`);
    const html = await response.text();
    expect(html).not.toContain('data-turnstile-api');
    expect(html).toContain('<meta name="turnstile-site-key" content="" />');
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-src 'none'");
  });

  it('writes the site key in, allows Turnstile on the form page only, and adds the beacon when configured', async () => {
    const { env } = await import('cloudflare:workers');
    const { default: worker } = await import('../worker/index.ts');
    const configured = {
      ...env,
      TURNSTILE_SITE_KEY: '0x4AAAAtestkey',
      CF_ANALYTICS_TOKEN: 'beacon-token',
    };
    const form = await worker.fetch(new Request(`${SITE_URL}/early-access/`), configured);
    const html = await form.text();
    expect(html).toContain('content="0x4AAAAtestkey"');
    expect(html).toContain('data-turnstile-api');
    expect(html).toContain(`data-cf-beacon='{"token":"beacon-token"}'`);
    const formCsp = form.headers.get('Content-Security-Policy') ?? '';
    expect(formCsp).toContain('frame-src https://challenges.cloudflare.com');
    expect(formCsp).toContain('https://static.cloudflareinsights.com');
    expect(formCsp).toContain("connect-src 'self' https://cloudflareinsights.com");
    const home = await worker.fetch(new Request(`${SITE_URL}/`), configured);
    expect(home.headers.get('Content-Security-Policy')).not.toContain('challenges.cloudflare.com');
  });

  it('sends a page asked for without its trailing slash to the address with it, permanently', async () => {
    const response = await get(`${SITE_URL}/early-access?from=ad`, { redirect: 'manual' });
    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('/early-access/?from=ad');
    const twin = await get(`${SITE_URL}/features/racks.md`, { redirect: 'manual' });
    expect(twin.status).toBe(200);
  });

  it('serves a markdown twin as UTF-8 markdown that names its page as canonical', async () => {
    const response = await get(`${SITE_URL}/features/racks.md`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Link')).toBe(
      '<https://cablefolio.com/features/racks/>; rel="canonical"',
    );
  });

  it('gives hashed assets a year of immutable caching', async () => {
    const response = await get(`${SITE_URL}/assets/fixture-0123abcd.css`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  it('answers an unknown path with the 404 page and a 404 status', async () => {
    const response = await get(`${SITE_URL}/no-such-page/`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Fixture not found');
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
  });
});
