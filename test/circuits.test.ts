// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { Circuit } from '../shared/schemas/circuit.ts';
import type { ExportBody } from '../worker/db/export.ts';

// ISP circuits against the real Worker: one table per client, the shapes the
// schema checks, a WAN link that points at one by id and keeps its own address,
// a contract end on the dashboard's expiring-records list, every write in the
// client's history, in the export and the report, and gone with the client.

let api: ApiClient;
let site: Site;
let circuit: Circuit;

const ROW = {
  reference: '',
  bandwidthDownMbps: null,
  bandwidthUpMbps: null,
  handoff: '',
  aEnd: '',
  zEnd: '',
  supportPhone: '',
  accountNumber: '',
  contractStart: '',
  contractEnd: '',
  notes: '',
};

/** Today plus a number of days, as an ISO day. */
function inDays(days: number): string {
  const day = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return day.toISOString().slice(0, 'YYYY-MM-DD'.length);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Circuit Co', property: 'Harbor Clinic' });
});

describe('the ISP circuits of a client', () => {
  it('adds one, refusing a shape it will not store', async () => {
    const created = await api<{ circuit: Circuit }>(
      `/api/clients/${site.client}/circuits`,
      {
        method: 'POST',
        json: {
          ...ROW,
          provider: ' Spectrum ',
          reference: 'ACME-12345',
          bandwidthDownMbps: 1000,
          bandwidthUpMbps: 100,
          handoff: 'RJ45 copper',
          contractEnd: inDays(30),
          supportPhone: '800-555-0199',
        },
      },
      HTTP_STATUS.CREATED,
    );
    circuit = created.circuit;
    expect(circuit).toMatchObject({
      clientId: site.client,
      provider: 'Spectrum',
      bandwidthDownMbps: 1000,
      handoff: 'RJ45 copper',
    });
    for (const [body, path] of [
      [{ ...ROW, provider: '  ' }, 'provider'],
      [{ ...ROW, provider: 'Spectrum', handoff: 'carrier pigeon' }, 'handoff'],
      [{ ...ROW, provider: 'Spectrum', contractEnd: '2027-1-1' }, 'contractEnd'],
      [{ ...ROW, provider: 'Spectrum', bandwidthDownMbps: -5 }, 'bandwidthDownMbps'],
    ] as const) {
      const refused = await api<{ error: string; issues: { path: string }[] }>(
        `/api/clients/${site.client}/circuits`,
        { method: 'POST', json: body },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
      expect(refused.issues.map((issue) => issue.path)).toEqual([path]);
    }
    expect(await nodeHistory(api, 'clients', site.client)).toContain(
      'circuit_added: Spectrum · ACME-12345 · 1 Gbps / 100 Mbps',
    );
  });

  it('is named by a gateway’s WAN link, which keeps its own address', async () => {
    const { item } = await api<{ item: { id: string; details: Record<string, unknown> } }>(
      `/api/rooms/${site.room}/items`,
      {
        method: 'POST',
        json: {
          type: 'router',
          name: 'Edge',
          make: '',
          model: '',
          serial: '',
          ipAddress: '',
          macAddress: '',
          firmware: '',
          locationNote: '',
          extras: [],
          details: {
            wans: [
              {
                label: 'Primary',
                isp: 'Spectrum',
                mode: 'Static',
                ipAddress: '203.0.113.10',
                gateway: '203.0.113.9',
                vlan: '',
                interfaceName: 'WAN1',
                circuitId: circuit.id,
              },
            ],
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const wans = item.details['wans'] as { circuitId?: string; ipAddress: string }[];
    expect(wans[0]?.circuitId).toBe(circuit.id);
    expect(wans[0]?.ipAddress).toBe('203.0.113.10');
  });

  it('raises a contract ending soon beside the expiring records', async () => {
    const attention = await api<Attention>('/api/attention');
    expect(
      attention.recordsExpiringSoon.rows.map((row) => [row.name, row.detail.split(' · ', 1)[0]]),
    ).toContainEqual(['Spectrum · ACME-12345', 'Circuit']);
    // It opens on the client's network part, where its circuits are.
    const row = attention.recordsExpiringSoon.rows.find((entry) => entry.name.startsWith('Spec'));
    expect(row?.href).toBe(`/clients/${site.client}/network`);
  });

  it('exports every circuit, prints them in the report, and goes with its client', async () => {
    const body = await api<ExportBody>('/api/export');
    expect(body.tables.circuits.map((row) => row['provider'])).toContain('Spectrum');
    const response = await call(`/api/clients/${site.client}/report`, { cookie: await login() });
    const html = await response.text();
    expect(html).toContain('<p class="meta">Circuits</p>');
    expect(html).toContain('<td data-label="Reference"><span class="nobr">ACME-12345</span></td>');

    await api(`/api/circuits/${circuit.id}`, { method: 'PATCH', json: { reference: 'ACME-9' } });
    expect(await nodeHistory(api, 'clients', site.client)).toContain(
      'circuit_edited: Spectrum · ACME-9 · 1 Gbps / 100 Mbps: Circuit reference',
    );
    await api(`/api/circuits/${circuit.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await api(`/api/circuits/${circuit.id}`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('persists monthlyCostCents on create/patch and rejects negative costs', async () => {
    const created = await api<{ circuit: Circuit }>(
      `/api/clients/${site.client}/circuits`,
      {
        method: 'POST',
        json: {
          provider: 'Zayo',
          reference: 'ZY-99',
          bandwidthDownMbps: 1000,
          bandwidthUpMbps: 1000,
          handoff: 'RJ45 copper',
          aEnd: 'MDF',
          zEnd: 'POP',
          supportPhone: '',
          accountNumber: 'ACC-ZY',
          monthlyCostCents: 89_500,
          contractStart: '2026-01-01',
          contractEnd: '2029-01-01',
          notes: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(created.circuit.monthlyCostCents).toBe(89_500);

    const updated = await api<{ circuit: Circuit }>(`/api/circuits/${created.circuit.id}`, {
      method: 'PATCH',
      json: { monthlyCostCents: 75_000 },
    });
    expect(updated.circuit.monthlyCostCents).toBe(75_000);

    await api(
      `/api/circuits/${created.circuit.id}`,
      { method: 'PATCH', json: { monthlyCostCents: -100 } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(`/api/circuits/${created.circuit.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});
