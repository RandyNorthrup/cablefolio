// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, SECRET_LINK_PATH_PREFIX } from '../shared/constants.ts';
import { addAccount, apiClient, call, login, signInAs, tokenClient } from './helpers.ts';
import { createSite } from './site.ts';
import type { Organization } from '../shared/schemas/organization.ts';
import type { SessionStatus, User } from '../shared/schemas/user.ts';

const USER_PASSWORD = 'i18n-user-phrase-long-1';
let ownerCookie = '';

beforeAll(async () => {
  ownerCookie = await login();
});

describe('locale and currency preferences', () => {
  it('returns default locale/currency on session and lets users update their profile locale', async () => {
    const api = apiClient(ownerCookie);
    const before = await api<SessionStatus>('/api/auth/session');
    expect(before.locale).toBeNull();
    expect(before.organizationLocale).toBe('en');
    expect(before.organizationCurrency).toBe('USD');

    await api(
      '/api/users/me',
      { method: 'PATCH', json: { locale: 'xx-YY' } },
      HTTP_STATUS.BAD_REQUEST,
    );

    const setEn = await api<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { locale: 'en' },
    });
    expect(setEn.user.locale).toBe('en');

    const cleared = await api<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { locale: null },
    });
    expect(cleared.user.locale).toBeNull();
  });

  it('lets managers update organization currency, formats reports with it, and refuses invalid/non-manager/bearer calls', async () => {
    const owner = apiClient(ownerCookie);
    const staffUsername = `i18n-staff-${crypto.randomUUID().slice(0, 8)}`;
    await addAccount(owner, staffUsername, USER_PASSWORD, 'user');
    const staffCookie = await signInAs(staffUsername, USER_PASSWORD);
    const staff = apiClient(staffCookie);

    await staff(
      '/api/organization/preferences',
      { method: 'PUT', json: { currency: 'EUR' } },
      HTTP_STATUS.FORBIDDEN,
    );

    const tokenRes = await owner<{ secret: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'i18n-bearer-test', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const bearer = tokenClient(tokenRes.secret);
    const bearerDenied = await bearer<{ error: string }>(
      '/api/organization/preferences',
      { method: 'PUT', json: { currency: 'EUR' } },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(bearerDenied.error).toBe(API_ERROR.TOKEN_NOT_ALLOWED);

    await owner(
      '/api/organization/preferences',
      { method: 'PUT', json: { currency: 'eur' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await owner(
      '/api/organization/preferences',
      { method: 'PUT', json: { currency: '123' } },
      HTTP_STATUS.BAD_REQUEST,
    );

    const updated = await owner<{ organization: Organization }>('/api/organization/preferences', {
      method: 'PUT',
      json: { locale: 'en', currency: 'EUR' },
    });
    expect(updated.organization.currency).toBe('EUR');
    expect(updated.organization.locale).toBe('en');

    try {
      const site = await createSite(owner, { client: 'Euro Clinic' });
      await owner(`/api/items/${site.item}`, { method: 'PATCH', json: { costCents: 129_900 } });
      const report = await call(`/api/properties/${site.property}/report`, {
        cookie: ownerCookie,
      });
      expect(report.status).toBe(HTTP_STATUS.OK);
      const html = await report.text();
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('€1,299.00');
    } finally {
      const restored = await owner<{ organization: Organization }>(
        '/api/organization/preferences',
        { method: 'PUT', json: { currency: 'USD' } },
      );
      expect(restored.organization.currency).toBe('USD');
    }
  });

  it('sets <html lang="en-XA"> on Worker HTML pages and translates API errors for Accept-Language: en-XA', async () => {
    const res = await call(`${SECRET_LINK_PATH_PREFIX}/nonexistent-token-for-lang-check`, {
      headers: { 'Accept-Language': 'en-XA, en;q=0.5' },
    });
    const body = await res.text();
    expect(body).toContain('<html lang="en-XA">');

    const unauthEn = await call('/api/clients');
    const unauthEnBody = await unauthEn.json<{ message: string }>();
    expect(unauthEnBody.message).toBe('Sign in required');

    const unauthPseudo = await call('/api/clients', {
      headers: { 'Accept-Language': 'en-XA' },
    });
    const unauthPseudoBody = await unauthPseudo.json<{ message: string }>();
    expect(unauthPseudoBody.message.startsWith('[')).toBe(true);
    expect(unauthPseudoBody.message).not.toBe('Sign in required');
  });
});
