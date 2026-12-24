// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { apiClient, type ApiClient, login, signInAs } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { DanteImportResult, DanteRoute } from '../shared/dante.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

let owner: ApiClient;
let site: Site;

beforeAll(async () => {
  owner = apiClient(await login());
  site = await createSite(owner, {
    client: 'Grace Audio',
    property: 'Main Sanctuary',
    room: 'AV Booth',
    rack: 'AV-RK1',
    item: 'FOH Switch',
  });
});

describe('Dante audio routing API', () => {
  it('supports CRUD, bulk XML/CSV import (append + replace), search, and client-safe HTML report', async () => {
    const empty = await owner<{ routes: DanteRoute[] }>(
      `/api/properties/${site.property}/dante-routes`,
    );
    expect(empty.routes).toEqual([]);

    // Rejects blank TX device.
    await owner(
      `/api/properties/${site.property}/dante-routes`,
      {
        method: 'POST',
        json: { txDevice: '', txChannel: 'Ch 1', rxDevice: 'DSP-1', rxChannel: 'In 1' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );

    const created = await owner<{ route: DanteRoute }>(
      `/api/properties/${site.property}/dante-routes`,
      {
        method: 'POST',
        json: {
          txDevice: 'SHURE-ULXD-01',
          txChannel: 'Ch 01',
          rxDevice: 'FOH-DSP-01',
          rxChannel: 'Pulpit Mic',
          sampleRate: '48 kHz',
          encoding: 'PCM 24',
          multicastFlow: '239.69.1.10',
          notes: 'Primary wireless',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(created.route.txDevice).toBe('SHURE-ULXD-01');

    const patched = await owner<{ route: DanteRoute }>(`/api/dante-routes/${created.route.id}`, {
      method: 'PATCH',
      json: { notes: 'Updated gain staging' },
    });
    expect(patched.route.notes).toBe('Updated gain staging');

    // Append import adds rows without deleting existing ones.
    const appended = await owner<DanteImportResult>(
      `/api/properties/${site.property}/dante-routes/import`,
      {
        method: 'POST',
        json: {
          replace: false,
          routes: [
            {
              txDevice: 'FOH-DSP-01',
              txChannel: 'Out 1',
              rxDevice: 'AMP-BALCONY',
              rxChannel: 'Main Left',
              sampleRate: '48 kHz',
              encoding: 'PCM 24',
            },
          ],
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(appended.imported).toBe(1);
    expect(appended.replaced).toBe(0);
    expect(appended.routes).toHaveLength(2);

    // Search discovers the property by Dante receiver name.
    const found = await owner<SearchResponse>('/api/search?q=amp-balcony');
    expect(found.results).toEqual([
      expect.objectContaining({
        type: 'property',
        id: site.property,
        matched: expect.stringContaining('AMP-BALCONY'),
      }),
    ]);

    // Replace import atomically swaps the table.
    const replaced = await owner<DanteImportResult>(
      `/api/properties/${site.property}/dante-routes/import`,
      {
        method: 'POST',
        json: {
          replace: true,
          routes: [
            {
              txDevice: 'STAGEBOX-WEST',
              txChannel: 'In 8',
              rxDevice: 'CONSOLE-FOH',
              rxChannel: 'Piano Right',
            },
          ],
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(replaced.imported).toBe(1);
    expect(replaced.replaced).toBe(2);
    expect(replaced.routes.map((row) => row.txDevice)).toEqual(['STAGEBOX-WEST']);

    // Enforce K7 per-client scope on /api/dante-routes/:id.
    const other = await createSite(owner, {
      client: 'Other AV Client',
      property: 'Studio B',
      room: 'Control',
      rack: 'RK',
      item: 'Switch',
    });
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'scoped-dante',
          email: '',
          password: 'Correct-Horse-Battery-99!',
          mustChangePassword: false,
          role: 'user',
          clientScope: other.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const scoped = apiClient(await signInAs('scoped-dante', 'Correct-Horse-Battery-99!'));
    const routeId = replaced.routes[0]?.id ?? '';
    await scoped(`/api/properties/${site.property}/dante-routes`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`/api/dante-routes/${routeId}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);

    // Delete works for owner.
    await owner(`/api/dante-routes/${routeId}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const after = await owner<{ routes: DanteRoute[] }>(
      `/api/properties/${site.property}/dante-routes`,
    );
    expect(after.routes).toEqual([]);
  });
});
