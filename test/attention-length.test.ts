// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Overview } from '../shared/schemas/overview.ts';

// The cable-length warning gap: a run longer than its cable type's recommended
// maximum is flagged on the dashboard and listed on the attention page, while a
// run within the ceiling is not.

let cookie = '';
let api: ApiClient;
let site: Site;

function drop(overrides: Record<string, unknown>) {
  return {
    label: 'D-01',
    lengthValue: 60,
    lengthUnit: 'm',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: null,
    ...overrides,
  };
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Length Co', room: 'Office' });
  // A 130 m Cat6 run is over the 100 m ceiling; a 60 m Cat6 run is within it;
  // a 500 m coax run has no ceiling to pass.
  await api(
    `/api/rooms/${site.room}/drops`,
    { method: 'POST', json: drop({ label: 'D-LONG', lengthValue: 130 }) },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/drops`,
    { method: 'POST', json: drop({ label: 'D-OK', lengthValue: 60 }) },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: drop({
        label: 'D-COAX',
        lengthValue: 500,
        cableType: 'coax_rg6',
        terminationType: 'f_connector',
      }),
    },
    HTTP_STATUS.CREATED,
  );
});

describe('cable-length warnings', () => {
  it('counts only the run past its cable type’s maximum on the dashboard', async () => {
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.runsOverLength).toBe(1);
  });

  it('lists the over-length run with the ceiling it passed', async () => {
    const attention = await api<Attention>('/api/attention');
    expect(attention.runsOverLength.total).toBe(1);
    expect(attention.runsOverLength.rows[0]?.name).toBe('D-LONG');
    expect(attention.runsOverLength.rows[0]?.detail).toContain('over 100 m');
  });
});
