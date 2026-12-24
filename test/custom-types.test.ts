// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { customTypeSchema, type CustomType } from '../shared/schemas/custom-type.ts';
import { itemSchema } from '../shared/schemas/item.ts';
import { recordSchema } from '../shared/schemas/record.ts';
import { searchResponseSchema } from '../shared/schemas/search.ts';
import { customFieldsFixture } from '../shared/test-fixtures.ts';
import { addAccount, apiClient, call, login, signInAs, type ApiClient } from './helpers.ts';
import { createSite, createUserSession, nodeHistory, type Site } from './site.ts';

let api: ApiClient;
let site: Site;
const FIELDS = customFieldsFixture();
async function definition(name: string, target: 'record' | 'item' = 'record'): Promise<CustomType> {
  const result = await api<{ customType: unknown }>(
    '/api/custom-types',
    { method: 'POST', json: { name, target, fields: FIELDS } },
    HTTP_STATUS.CREATED,
  );
  return customTypeSchema.parse(result.customType);
}
beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Custom assets', property: 'HQ' });
});

describe('custom assets through the Worker', () => {
  it('are the organization’s own list, which an admin limited to one client reads and never changes', async () => {
    const account = await addAccount(api, 'custom-limited', 'one-client-only-phrase-1', 'admin');
    await api(`/api/users/${account.id}`, { method: 'PATCH', json: { clientScope: site.client } });
    const limited = apiClient(await signInAs('custom-limited', 'one-client-only-phrase-1'));
    const type = await definition('Shared layout');
    const { types } = await limited<{ types: { id: string }[] }>('/api/custom-types');
    expect(types.map(({ id }) => id)).toContain(type.id);
    await limited(
      '/api/custom-types',
      { method: 'POST', json: { name: 'Mine alone', target: 'item', fields: FIELDS } },
      HTTP_STATUS.FORBIDDEN,
    );
    await limited(
      `/api/custom-types/${type.id}`,
      { method: 'PATCH', json: { name: 'Renamed' } },
      HTTP_STATUS.FORBIDDEN,
    );
  });
  it('requires authentication, manager definition writes, CSRF, and valid field definitions', async () => {
    const anonymous = await call('/api/custom-types');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const plain = apiClient(
      await createUserSession(api, 'custom-plain', 'custom-test-passphrase-52'),
    );
    await plain(
      '/api/custom-types',
      { method: 'POST', json: { name: 'Forbidden', target: 'item', fields: FIELDS } },
      HTTP_STATUS.FORBIDDEN,
    );
    const csrf = await call('/api/custom-types', {
      cookie: await login(),
      method: 'POST',
      headers: { Origin: 'https://elsewhere.example' },
      json: { name: 'CSRF', target: 'item', fields: FIELDS },
    });
    expect(csrf.status).toBe(HTTP_STATUS.FORBIDDEN);
    await api(
      '/api/custom-types',
      { method: 'POST', json: { name: 'Bad', target: 'record', fields: [FIELDS[0], FIELDS[0]] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const type = await definition('Internet');
    const unused = await api<{ customType: unknown }>(`/api/custom-types/${type.id}`, {
      method: 'PATCH',
      json: { fields: [FIELDS[1]] },
    });
    expect(customTypeSchema.parse(unused.customType).fields.map((field) => field.key)).toEqual([
      'speed',
    ]);
    await api(
      '/api/custom-types',
      { method: 'POST', json: { name: 'internet', target: 'record', fields: FIELDS } },
      HTTP_STATUS.CONFLICT,
    );
    await plain(
      `/api/custom-types/${type.id}`,
      { method: 'PATCH', json: { archived: true } },
      HTTP_STATUS.FORBIDDEN,
    );
  });
  it('rejects mismatched values at device and record write boundaries', async () => {
    const type = await definition('WAN contract');
    const device = await definition('Network device', 'item');
    const path = `/api/properties/${site.property}/records`;
    await api(
      '/api/presets',
      {
        method: 'POST',
        json: {
          name: 'Invalid custom defaults',
          type: 'switch',
          make: '',
          model: '',
          details: { customType: device.id, custom: { provider: 'ISP', enabled: 'false' } },
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );

    const base = { name: 'Primary WAN', kind: 'other', expiresOn: '', customTypeId: type.id };
    for (const values of [
      { provider: 'ISP', enabled: 'false' },
      { provider: 'ISP', enabled: false, speed: '100' },
      { provider: 'ISP', enabled: false, renewal: '2027-02-29' },
      { provider: 'ISP', enabled: false, tier: 'Enterprise' },
      { provider: 'ISP', enabled: false, rogue: 'x' },
      { enabled: false },
    ])
      await api(
        path,
        { method: 'POST', json: { ...base, customValues: values } },
        HTTP_STATUS.BAD_REQUEST,
      );
    for (const website of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd']) {
      const custom = { provider: 'ISP', enabled: false, website };
      await api(
        path,
        { method: 'POST', json: { ...base, customValues: custom } },
        HTTP_STATUS.BAD_REQUEST,
      );
      await api(
        `/api/items/${site.item}`,
        { method: 'PATCH', json: { details: { customType: device.id, custom } } },
        HTTP_STATUS.BAD_REQUEST,
      );
    }
    await api(
      path,
      {
        method: 'POST',
        json: {
          ...base,
          customTypeId: device.id,
          customValues: { provider: 'ISP', enabled: true },
        },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const values = {
      provider: 'Fiber unique512 <script>alert(1)</script>',
      enabled: false,
      speed: 0,
      renewal: '2028-02-29',
      tier: 'Pro',
      website: 'https://example.com/wan',
    };
    const { record: raw } = await api<{ record: unknown }>(
      path,
      { method: 'POST', json: { ...base, customValues: values } },
      HTTP_STATUS.CREATED,
    );
    const record = recordSchema.parse(raw);
    const replayBody = { ...base, customValues: values, id: record.id };
    const replay = await api<{ record: unknown }>(path, { method: 'POST', json: replayBody });
    expect(recordSchema.parse(replay.record).id).toBe(record.id);
    await api(
      `/api/clients/${site.client}/records`,
      { method: 'POST', json: replayBody },
      HTTP_STATUS.CONFLICT,
    );

    const dated = await api<{ record: unknown }>(
      path,
      {
        method: 'POST',
        json: { kind: 'contract', name: 'Renewal first', expiresOn: '2026-01-01' },
      },
      HTTP_STATUS.CREATED,
    );
    const datedRead = await api<{ record: unknown }>(
      `/api/records/${recordSchema.parse(dated.record).id}`,
    );
    expect(datedRead, 'Create and read must expose the same stored record defaults').toEqual(dated);
    const ordered = await api<{ records: unknown[] }>(path);
    expect(ordered.records.map((row) => recordSchema.parse(row).id)).toEqual([
      recordSchema.parse(dated.record).id,
      record.id,
    ]);

    expect(record).toMatchObject({
      clientId: site.client,
      propertyId: site.property,
      expiresOn: '',
      customValues: values,
    });
    await api(
      `/api/records/${record.id}`,
      { method: 'PATCH', json: { customValues: { ...values, speed: 'invalid' } } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const after = await api<{ record: unknown }>(`/api/records/${record.id}`);
    expect(recordSchema.parse(after.record).customValues).toEqual(values);
    const { item } = await api<{ item: unknown }>(`/api/items/${site.item}`, {
      method: 'PATCH',
      json: { details: { customType: device.id, custom: values } },
    });
    expect(itemSchema.parse(item).details['custom']).toEqual(values);
    const booleans = searchResponseSchema.parse(await api('/api/search?q=false'));
    expect(booleans.results.map((entry) => entry.id)).toContain(site.item);
    expect(booleans.results.map((entry) => entry.id)).not.toContain(site.rack);

    const search = await api<{ results: unknown[] }>('/api/search?q=unique512');
    expect(JSON.stringify(search)).toContain(site.property);
    const bundle = await api<{ records: unknown[]; customTypes: unknown[] }>(
      `/api/properties/${site.property}/offline`,
    );
    expect(bundle.records.map((row) => recordSchema.parse(row).id)).toContain(record.id);
    expect(bundle.customTypes.map((row) => customTypeSchema.parse(row).id)).toContain(type.id);
    const history = await nodeHistory(api, 'items', site.item);
    expect(history.some((row) => row.includes('Custom provider'))).toBe(true);
    const report = await call(`/api/properties/${site.property}/report`, { cookie: await login() });
    expect(report.status).toBe(HTTP_STATUS.OK);
    const html = await report.text();
    expect(html).toContain('Fiber unique512 &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    const exported = await call('/api/export', { cookie: await login() });
    expect(exported.status).toBe(HTTP_STATUS.OK);
    const exportText = await exported.text();
    expect(exportText).toContain('custom_types');
    expect(exportText).toContain('Fiber unique512');
  });
  it('keeps existing values and permits compatible schema changes while archive blocks new assignments', async () => {
    const type = await definition('Asset retention');
    const input = {
      kind: 'other',
      name: 'Retained',
      expiresOn: '',
      customTypeId: type.id,
      customValues: { provider: 'Stay', enabled: true },
    };
    const { record: raw } = await api<{ record: unknown }>(
      `/api/properties/${site.property}/records`,
      { method: 'POST', json: input },
      HTTP_STATUS.CREATED,
    );
    const record = recordSchema.parse(raw);
    await api(
      `/api/custom-types/${type.id}`,
      { method: 'PATCH', json: { fields: [] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/custom-types/${type.id}`,
      { method: 'PATCH', json: { fields: FIELDS.slice(1) } },
      HTTP_STATUS.CONFLICT,
    );
    const { customType } = await api<{ customType: unknown }>(`/api/custom-types/${type.id}`, {
      method: 'PATCH',
      json: {
        fields: [
          ...FIELDS,
          { key: 'notes', label: 'Notes', kind: 'text', required: false, options: [] },
        ],
        name: 'Asset retention renamed',
        archived: true,
      },
    });
    expect(customTypeSchema.parse(customType).archived).toBe(true);
    await api(
      `/api/properties/${site.property}/records`,
      { method: 'POST', json: input },
      HTTP_STATUS.BAD_REQUEST,
    );
    const updated = await api<{ record: unknown }>(`/api/records/${record.id}`, {
      method: 'PATCH',
      json: { customValues: { ...input.customValues, notes: 'Still editable' } },
    });
    expect(recordSchema.parse(updated.record).customValues).toEqual({
      provider: 'Stay',
      enabled: true,
      notes: 'Still editable',
    });
    const other = await createSite(api, { client: 'Second custom client' });
    const account = await env.DB.prepare('SELECT id FROM users WHERE username = ?1')
      .bind('custom-plain')
      .first<{ id: string }>();
    expect(account).not.toBeNull();
    if (account === null) throw new Error('Test account missing');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?1 WHERE user_id = ?2')
      .bind(other.client, account.id)
      .run();
    const response = await call('/api/auth/login', {
      method: 'POST',
      json: { username: 'custom-plain', password: 'custom-test-passphrase-52' },
    });
    const cookie = response.headers.get('Set-Cookie')?.split(';', 1)[0]?.split('=', 2)[1];
    if (cookie === undefined) throw new Error('Test session missing');
    const scoped = apiClient(cookie);
    await scoped(`/api/records/${record.id}`, {}, HTTP_STATUS.NOT_FOUND);
    await scoped(`/api/records/${record.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/records/${record.id}`, {}, HTTP_STATUS.NOT_FOUND);
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM custom_types WHERE id = ?1')
        .bind(type.id)
        .first('n'),
    ).toBe(1);
  });
});
