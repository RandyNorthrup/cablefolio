// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import { createSite, itemHistory, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { ServiceEntry } from '../shared/schemas/service-entry.ts';

// A device's service history against the real Worker: visits, inspections,
// repairs, and deficiencies on one device, each write a change on the device
// and its ancestors, the open deficiencies counted on the dashboard and listed
// on the attention page, and the lot gone with the device.

let api: ApiClient;
let site: Site;

async function addEntry(
  itemId: string,
  input: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<ServiceEntry> {
  const { entry } = await api<{ entry: ServiceEntry }>(
    `/api/items/${itemId}/service`,
    { method: 'POST', json: { kind: 'service', summary: 'Visit', ...input } },
    expected,
  );
  return entry;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Service Co', property: 'Service Site', item: 'Core' });
});

describe('service entries on a device', () => {
  it('records the work, the day, and who, newest first, with a history row each time', async () => {
    const older = await addEntry(site.item, {
      kind: 'inspection',
      status: 'closed',
      summary: 'Annual inspection',
      occurredOn: '2026-01-15',
      technician: 'Sam',
      notes: 'Everything in order',
    });
    const newer = await addEntry(site.item, {
      kind: 'repair',
      status: 'closed',
      summary: 'Replaced the fan',
      occurredOn: '2026-08-02',
    });
    // An entry with no date sits after the dated ones rather than first.
    const undated = await addEntry(site.item, { summary: 'Site call, no date recorded' });

    const { entries } = await api<{ entries: ServiceEntry[] }>(`/api/items/${site.item}/service`);
    expect(entries.map((entry) => entry.id)).toEqual([newer.id, older.id, undated.id]);
    expect(entries[1]).toMatchObject({
      kind: 'inspection',
      status: 'closed',
      technician: 'Sam',
      notes: 'Everything in order',
    });
    // The writer's own account is kept beside it, so the row still reads later.
    expect(entries[0]?.username).not.toBe('');
    expect(await itemHistory(api, site.item)).toContain(
      'service_added: Site call, no date recorded',
    );

    // An edit names the change field by field, in words rather than keys.
    await api<{ entry: ServiceEntry }>(`/api/service/${older.id}`, {
      method: 'PATCH',
      json: { kind: 'service', technician: 'Alex' },
    });
    expect(await itemHistory(api, site.item)).toContain(
      'service_edited: Annual inspection: Kind, Who',
    );
  });

  it('refuses an entry with no summary, a kind it does not know, and a device that is not there', async () => {
    // A 400 answers with a message rather than an entry, so the helper's
    // destructured `entry` is undefined: the status is the assertion.
    await addEntry(site.item, { summary: ' '.repeat(3) }, HTTP_STATUS.BAD_REQUEST);
    await addEntry(site.item, { kind: 'cleaning' }, HTTP_STATUS.BAD_REQUEST);
    const missing = await api<{ message: string }>(
      '/api/items/00000000-0000-4000-8000-000000000000/service',
      { method: 'POST', json: { kind: 'service', summary: 'Nowhere' } },
      HTTP_STATUS.NOT_FOUND,
    );
    expect(missing.message).toContain('Device');
  });

  it('counts an open deficiency on the dashboard until it is closed', async () => {
    const deficiency = await addEntry(site.item, {
      kind: 'deficiency',
      status: 'open',
      summary: 'Bent bracket',
      occurredOn: '2026-09-01',
      technician: 'Sam',
    });
    const before = await api<Overview>('/api/overview');
    expect(before.gaps.openDeficiencies).toBeGreaterThan(0);
    const attention = await api<Attention>('/api/attention');
    const row = attention.openDeficiencies.rows.find((entry) => entry.id === site.item);
    // The row is the device, so it opens the page the entry can be closed on.
    expect(row).toMatchObject({ type: 'item' });
    expect(row?.detail).toContain('Bent bracket');
    expect(row?.detail).toContain('Sam');

    await api<{ entry: ServiceEntry }>(`/api/service/${deficiency.id}`, {
      method: 'PATCH',
      json: { status: 'closed' },
    });
    const after = await api<Attention>('/api/attention');
    expect(after.openDeficiencies.rows.map((entry) => entry.id)).not.toContain(site.item);
    // The dashboard's count drops with it: a closed deficiency is not a gap.
    const afterOverview = await api<Overview>('/api/overview');
    expect(afterOverview.gaps.openDeficiencies - before.gaps.openDeficiencies).toBe(-1);
  });

  it('removes one entry, and takes them all when the device goes', async () => {
    const gone = await createSite(api, { client: 'Temp Service', property: 'Temp' });
    const entry = await addEntry(gone.item, { summary: 'Temporary note' });
    await api(`/api/service/${entry.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await itemHistory(api, gone.item)).toContain('service_removed: Temporary note');

    await addEntry(gone.item, { summary: 'Another' });
    await api(`/api/items/${gone.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const left = await env.DB.prepare(
      'SELECT count(*) AS n FROM item_service_entries WHERE item_id = ?1',
    )
      .bind(gone.item)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});
