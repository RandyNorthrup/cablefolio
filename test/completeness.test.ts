// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, photoForm, type Site } from './site.ts';
import type { Completeness } from '../shared/completeness.ts';

// The documentation score of a property against the real Worker: built from the
// property's tree and the photos, plans, contacts, and access codes the tree
// does not carry, on the property's own route and on the team's report cover,
// and never on a client's copy.

const PASSWORD = 'completeness-phrase-1';

let owner: ApiClient;
let site: Site;

async function scoreOf(propertyId: string): Promise<Completeness> {
  const { completeness } = await owner<{ completeness: Completeness }>(
    `/api/properties/${propertyId}/completeness`,
  );
  return completeness;
}

function checkOf(score: Completeness, key: string) {
  return score.checks.find((entry) => entry.key === key);
}

beforeAll(async () => {
  owner = apiClient(await login());
  site = await createSite(owner, { client: 'Score Co', property: 'Depot', item: 'Core switch' });
});

describe('documentation completeness', () => {
  it('scores a new property low, naming the switch that lacks a serial, a MAC, and a photo', async () => {
    const score = await scoreOf(site.property);
    expect(score.percent).toBeLessThan(100);
    expect(checkOf(score, 'deviceSerial')).toEqual({
      key: 'deviceSerial',
      done: 0,
      total: 1,
      missing: [{ type: 'item', id: site.item, name: 'Core switch' }],
    });
    expect(checkOf(score, 'deviceMac')?.done).toBe(0);
    expect(checkOf(score, 'devicePlace')).toMatchObject({ done: 1, total: 1 });
    expect(checkOf(score, 'roomOnPlan')).toMatchObject({ done: 0, total: 1 });
    expect(checkOf(score, 'address')).toMatchObject({ done: 0, total: 1, missing: [] });
    // No runs on the site yet: the run checks do not apply.
    expect(checkOf(score, 'runTested')).toBeUndefined();
  });

  it('rises as the gaps are filled: a serial, a MAC, a photo, an address, and a contact', async () => {
    const before = await scoreOf(site.property);
    await owner(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { serial: 'SN-1', macAddress: 'aa:bb:cc:dd:ee:ff' },
    });
    await owner(
      `/api/items/${site.item}/photos`,
      { method: 'POST', body: photoForm(jpegHeader(64, 48), jpegHeader(32, 24), 'Front') },
      HTTP_STATUS.CREATED,
    );
    await owner(`/api/properties/${site.property}`, {
      method: 'PATCH',
      json: { addressLine1: '1 Main St', parking: 'Lot behind' },
    });
    await owner(
      `/api/properties/${site.property}/contacts`,
      { method: 'POST', json: { name: 'Ana Ruiz', role: '', phone: '', email: '' } },
      HTTP_STATUS.CREATED,
    );
    const after = await scoreOf(site.property);
    expect(after.percent).toBeGreaterThan(before.percent);
    for (const key of [
      'deviceSerial',
      'deviceMac',
      'devicePhoto',
      'address',
      'contacts',
      'access',
    ]) {
      const entry = checkOf(after, key);
      expect({ key, done: entry?.done }).toEqual({ key, done: entry?.total });
    }
    // The room is still not on a plan, so the score stays short of 100.
    expect(after.percent).toBeLessThan(100);
    expect(checkOf(after, 'roomOnPlan')?.missing.map((node) => node.id)).toEqual([site.room]);
  });

  it('prints the score on the team’s report cover, and nothing of it on a shared copy', async () => {
    const report = await call(`/api/properties/${site.property}/report`, { cookie: await login() });
    const html = await report.text();
    const cover = html.slice(0, html.indexOf('</header>'));
    expect(cover).toMatch(/Depot: \d+% documented/u);
    expect(cover).toContain('Rooms not drawn on a floor plan');
    const { url } = await owner<{ url: string }>(
      `/api/properties/${site.property}/shares`,
      { method: 'POST', json: { label: 'Client', expiresInDays: 7 } },
      HTTP_STATUS.CREATED,
    );
    const shared = await call(new URL(url).pathname);
    expect(await shared.text()).not.toContain('documented');
  });

  it('puts a QR code to each room, rack, and device on the team’s report, and none on a client’s copy', async () => {
    const report = await call(`/api/properties/${site.property}/report`, {
      cookie: await login(),
    });
    const html = await report.text();
    // The site has one room, one rack, and one device.
    expect(html.match(/<svg class="qr" /gu)?.length ?? 0).toBe(3);
    expect(html).toContain('aria-label="QR code to open Core switch"');
    const { url } = await owner<{ url: string }>(
      `/api/properties/${site.property}/shares`,
      { method: 'POST', json: { label: 'QR check', expiresInDays: 7 } },
      HTTP_STATUS.CREATED,
    );
    const shared = await call(new URL(url).pathname);
    expect(await shared.text()).not.toContain('class="qr"');
  });

  it('is the team’s measure: a client’s portal account cannot read it, and a missing property is a 404', async () => {
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'score-portal',
          email: '',
          role: 'client',
          password: PASSWORD,
          mustChangePassword: false,
          clientScope: site.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = await call(`/api/properties/${site.property}/completeness`, {
      cookie: await signInAs('score-portal', PASSWORD),
    });
    expect(portal.status).toBe(HTTP_STATUS.FORBIDDEN);
    // The portal account's own report carries no codes to pages it cannot open.
    const portalReport = await call(`/api/properties/${site.property}/report`, {
      cookie: await signInAs('score-portal', PASSWORD),
    });
    expect(portalReport.status).toBe(HTTP_STATUS.OK);
    expect(await portalReport.text()).not.toContain('class="qr"');
    const missing = await call(
      '/api/properties/00000000-0000-4000-8000-000000000000/completeness',
      {
        cookie: await login(),
      },
    );
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});
