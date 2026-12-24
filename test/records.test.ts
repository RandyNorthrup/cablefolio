// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { ExpiringRecord } from '../shared/schemas/record.ts';
import type { SearchResponse } from '../shared/schemas/search.ts';

// Expiring records against the real Worker: things with a renewal date that are
// not devices, kept per client, edited with a history entry, found by search,
// feeding the two "Needs attention" lists, and gone with their client.

let api: ApiClient;
let site: Site;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ISO_DATE = 'YYYY-MM-DD'.length;

/** A date `offset` days from now, as 'YYYY-MM-DD', to match how the Worker judges expiry. */
function day(offset: number): string {
  return new Date(Date.now() + offset * MS_PER_DAY).toISOString().slice(0, ISO_DATE);
}

async function addRecord(
  clientId: string,
  input: { kind?: string; name: string; identifier?: string; expiresOn: string },
): Promise<ExpiringRecord> {
  const { record } = await api<{ record: ExpiringRecord }>(
    `/api/clients/${clientId}/records`,
    {
      method: 'POST',
      json: { kind: 'ssl_certificate', identifier: '', renewalNotes: '', ...input },
    },
    HTTP_STATUS.CREATED,
  );
  return record;
}

async function find(query: string): Promise<SearchResponse> {
  return await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Records Co', property: 'Records Site' });
});

describe('records', () => {
  it('needs a session, a client that exists, and a valid kind, name, and date', async () => {
    const anonymous = await call(`/api/clients/${site.client}/records`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const wrongKind = await call(`/api/clients/${site.property}/records`, {
      cookie: await login(),
    });
    expect(wrongKind.status).toBe(HTTP_STATUS.NOT_FOUND);
    for (const [body, path] of [
      [{ kind: 'ssl_certificate', name: '  ', expiresOn: day(30) }, 'name'],
      [{ kind: 'ssl_certificate', name: 'x', expiresOn: 'not-a-date' }, 'expiresOn'],
      [{ kind: 'nonsense', name: 'x', expiresOn: day(30) }, 'kind'],
    ] as const) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/clients/${site.client}/records`,
        { method: 'POST', json: { identifier: '', renewalNotes: '', ...body } },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual([path]);
    }
  });

  it('keeps a client’s records the soonest to expire first', async () => {
    const later = await addRecord(site.client, {
      kind: 'domain',
      name: 'records.example',
      expiresOn: day(200),
    });
    const sooner = await addRecord(site.client, {
      kind: 'contract',
      name: 'Support contract',
      expiresOn: day(40),
    });
    const { records } = await api<{ records: ExpiringRecord[] }>(
      `/api/clients/${site.client}/records`,
    );
    const ours = records.filter((record) => record.id === later.id || record.id === sooner.id);
    expect(ours.map((record) => record.name)).toEqual(['Support contract', 'records.example']);
  });

  it('edits a record field by field, showing the kind by its label in the history', async () => {
    const record = await addRecord(site.client, { name: 'star.example', expiresOn: day(90) });
    const single = await call(`/api/records/${record.id}`, { cookie: await login() });
    const etag = single.headers.get('ETag');
    expect(etag).not.toBeNull();

    await api<{ record: ExpiringRecord }>(`/api/records/${record.id}`, {
      method: 'PATCH',
      json: { kind: 'domain', name: 'star.example.com' },
    });
    const history = await nodeHistory(api, 'clients', site.client);
    expect(history).toContain('record_added: star.example');
    expect(
      history.some((line) => line.startsWith('record_edited: star.example.com: Kind, Name')),
    ).toBe(true);
    // A stale write is refused.
    const stale = await call(`/api/records/${record.id}`, {
      method: 'PATCH',
      cookie: await login(),
      json: { name: 'no' },
      headers: { 'If-Match': etag ?? '' },
    });
    expect(stale.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);
  });

  it('finds a record by its name and identifier, naming its client', async () => {
    await addRecord(site.client, {
      kind: 'licence',
      name: 'Fortinet FortiGate',
      identifier: 'FG-marker-omega',
      expiresOn: day(120),
    });
    const byName = await find('FortiGate');
    expect(byName.results.some((hit) => hit.matched.includes('Record Fortinet FortiGate'))).toBe(
      true,
    );
    const byId = await find('marker-omega');
    const hit = byId.results.find((entry) => entry.matched.startsWith('Record'));
    expect(hit).toMatchObject({ type: 'client', id: site.client });
  });

  it('feeds the expiring-soon and expired attention lists, but not a far-off record', async () => {
    const expiry = await createSite(api, { client: 'Expiry Co', property: 'Expiry Site' });
    await addRecord(expiry.client, { name: 'expired-cert.example', expiresOn: day(-3) });
    await addRecord(expiry.client, { name: 'soon-cert.example', expiresOn: day(20) });
    await addRecord(expiry.client, { name: 'far-cert.example', expiresOn: day(400) });

    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.recordsExpired).toBeGreaterThanOrEqual(1);
    expect(overview.gaps.recordsExpiringSoon).toBeGreaterThanOrEqual(1);

    const attention = await api<Attention>('/api/attention');
    const expired = attention.recordsExpired.rows.map((row) => row.name);
    const soon = attention.recordsExpiringSoon.rows.map((row) => row.name);
    expect(expired).toContain('expired-cert.example');
    expect(soon).toContain('soon-cert.example');
    // A record 400 days out is neither expiring soon nor expired.
    expect([...expired, ...soon]).not.toContain('far-cert.example');
    // The expired row names its client and links there, with a dated detail.
    const row = attention.recordsExpired.rows.find(
      (entry) => entry.name === 'expired-cert.example',
    );
    expect(row).toMatchObject({ type: 'client', id: expiry.client });
    expect(row?.detail).toMatch(/expired \d{4}-\d{2}-\d{2}/u);
  });

  it('keeps a zone as a record with no expiry, out of both attention lists', async () => {
    const zone = await addRecord(site.client, {
      kind: 'zone',
      name: 'Front of house',
      expiresOn: '',
    });
    expect(zone.kind).toBe('zone');
    expect(zone.expiresOn).toBe('');
    // A zone names an area; it never lapses, so neither list counts it.
    const attention = await api<Attention>('/api/attention');
    for (const list of [attention.recordsExpired, attention.recordsExpiringSoon]) {
      expect(list.rows.map((row) => row.name)).not.toContain('Front of house');
    }
    // It is found by name like any other record, and reads as a Zone. A
    // record's hit names the node it belongs to, with the record in `matched`.
    const found = await find('Front of house');
    expect(found.results.map((entry) => entry.matched)).toContain('Record Front of house · Zone');
  });

  it('deletes a record, and takes them all when the client is deleted', async () => {
    const gone = await createSite(api, { client: 'Temp Records', property: 'Temp' });
    const record = await addRecord(gone.client, { name: 'temp.example', expiresOn: day(50) });
    await api(`/api/records/${record.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await nodeHistory(api, 'clients', gone.client)).toContain(
      'record_removed: temp.example',
    );

    await addRecord(gone.client, { name: 'another.example', expiresOn: day(60) });
    await api(`/api/clients/${gone.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const remaining = await env.DB.prepare('SELECT count(*) AS n FROM records WHERE client_id = ?1')
      .bind(gone.client)
      .first<{ n: number }>();
    expect(remaining?.n).toBe(0);
  });
});
