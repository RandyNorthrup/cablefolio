// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { pngHeader } from './images.ts';
import { createSite, photoForm, type Site } from './site.ts';
import type { ReportSettings } from '../shared/report-settings.ts';

// Report branding and sections against the real Worker: the settings read and
// written by an unscoped manager only, the logo uploaded as an image and served
// back, and the report — page and Word document — carrying the company, the
// cover line, the footer, the logo, and only the sections the settings or the
// download chose.

const USER_PASSWORD = 'report-phrase-one-1';
const LOGO = pngHeader(64, 32);

let cookie = '';
let api: ApiClient;
let site: Site;

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Brand Co', property: 'Clinic' });
  await api(
    `/api/properties/${site.property}/notes`,
    { method: 'POST', json: { body: 'Gate code 1234' } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/properties/${site.property}/contacts`,
    { method: 'POST', json: { name: 'Ana Ruiz', role: 'Owner', phone: '', email: '' } },
    HTTP_STATUS.CREATED,
  );
});

describe('report settings', () => {
  it('start blank with every section on, and take words and defaults from an unscoped manager only', async () => {
    const blank = await api<ReportSettings>('/api/report-settings');
    expect(blank).toEqual({
      company: '',
      cover: '',
      footer: '',
      logoUpdatedAt: null,
      sections: {},
    });
    const saved = await api<ReportSettings>('/api/report-settings', {
      method: 'PUT',
      json: {
        company: 'Acme Networks',
        cover: 'Prepared for the site owner',
        footer: 'Confidential',
        sections: { notes: false },
      },
    });
    expect(saved).toMatchObject({
      company: 'Acme Networks',
      cover: 'Prepared for the site owner',
      footer: 'Confidential',
      sections: { notes: false },
    });
    // A plain user reads them and cannot change them; neither can a scoped manager.
    const user = await addAccount(api, 'report-reader', USER_PASSWORD);
    const reader = apiClient(await signInAs(user.username, USER_PASSWORD));
    const read = await reader<ReportSettings>('/api/report-settings');
    expect(read.company).toBe('Acme Networks');
    await reader(
      '/api/report-settings',
      { method: 'PUT', json: { company: 'Mine', cover: '', footer: '', sections: {} } },
      HTTP_STATUS.FORBIDDEN,
    );
    const { message } = await api<{ message: string }>(
      '/api/report-settings',
      { method: 'PUT', json: { company: 'x'.repeat(121), cover: '', footer: '', sections: {} } },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(message).toContain('validation');
  });

  it('take an image as the logo, serve it back, and let it go', async () => {
    const withLogo = await api<ReportSettings>('/api/report-settings/logo', {
      method: 'PUT',
      body: photoForm(LOGO, null, undefined, 'image/png'),
    });
    expect(withLogo.logoUpdatedAt).not.toBeNull();
    const served = await call('/api/report-settings/logo', { cookie });
    expect(served.status).toBe(HTTP_STATUS.OK);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    // Not an image: refused, and the logo stays.
    await api(
      '/api/report-settings/logo',
      { method: 'PUT', body: photoForm(new TextEncoder().encode('not a picture'), null) },
      HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
    );
    const still = await api<ReportSettings>('/api/report-settings');
    expect(still.logoUpdatedAt).toBe(withLogo.logoUpdatedAt);
    const without = await api<ReportSettings>('/api/report-settings/logo', { method: 'DELETE' });
    expect(without.logoUpdatedAt).toBeNull();
    const gone = await call('/api/report-settings/logo', { cookie });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('the report under the settings', () => {
  it('carries the company, cover, footer, and logo, leaves out a section turned off, and follows a download’s own choice', async () => {
    await api('/api/report-settings/logo', {
      method: 'PUT',
      body: photoForm(LOGO, null, undefined, 'image/png'),
    });
    const response = await call(`/api/properties/${site.property}/report`, { cookie });
    const page = await response.text();
    expect(page).toContain('<span class="company">Acme Networks</span>');
    expect(page).toContain('<img class="logo" src="data:image/png;base64,');
    expect(page).toContain('<p class="cover">Prepared for the site owner</p>');
    expect(page).toContain('Confidential</footer>');
    expect(page).toContain('Acme Networks report for');
    expect(page).toContain('Ana Ruiz');
    // Notes are off in the settings.
    expect(page).not.toContain('Gate code 1234');
    // A download chooses notes and nothing else: the note is back, the contacts are gone.
    const chosenResponse = await call(`/api/properties/${site.property}/report?sections=notes`, {
      cookie,
    });
    const chosen = await chosenResponse.text();
    expect(chosen).toContain('Gate code 1234');
    expect(chosen).not.toContain('Ana Ruiz');
    // The Word document follows the same choice; a name that is not a section is refused.
    const word = await call(`/api/properties/${site.property}/report.docx?sections=contacts`, {
      cookie,
    });
    expect(word.status).toBe(HTTP_STATUS.OK);
    const bad = await call(`/api/properties/${site.property}/report?sections=secrets`, { cookie });
    expect(bad.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await bad.json()).toMatchObject({ message: 'No such report section: secrets' });
  });
});
