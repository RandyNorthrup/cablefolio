// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { App } from '../App.tsx';
import * as saveFile from '../save-file.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, clientPath, IDS } from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import { expectCardPerRowOnPhone, expectGlyphActions } from '../test-utils/stacked-table.ts';
import type { Circuit } from '../../shared/schemas/circuit.ts';

// The "Circuits" section of a client page: a row per ISP service with its
// bandwidth each way, add through the section's sheet, edit and remove per row.

afterEach(() => {
  vi.restoreAllMocks();
});

const AT = '2026-09-15T00:00:00.000Z';
const PAGE = `/api/clients/${IDS.client}`;

const quantum: Circuit = {
  id: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d',
  clientId: IDS.client,
  provider: 'Quantum',
  reference: 'QF-2201',
  bandwidthDownMbps: 1000,
  bandwidthUpMbps: 100,
  handoff: 'RJ45 copper',
  aEnd: 'Demarc in the closet',
  zEnd: 'Quantum POP 4',
  supportPhone: '555-0100',
  accountNumber: 'ACC-9',
  monthlyCostCents: 19_900,
  contractStart: '2026-01-01',
  contractEnd: '2029-01-01',
  notes: '',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

/** A second service nobody has measured yet. */
const backup: Circuit = {
  ...quantum,
  id: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f',
  provider: 'Starlink',
  reference: '',
  bandwidthDownMbps: null,
  bandwidthUpMbps: null,
  handoff: '',
  monthlyCostCents: null,
  contractEnd: '',
  supportPhone: '',
};

function clientRoutes(table: readonly Circuit[]): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET ${PAGE}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [], path: clientPath },
    },
    [`GET ${PAGE}/circuits`]: { status: HTTP_STATUS.OK, body: { circuits: table } },
    [`GET ${PAGE}/articles`]: { status: HTTP_STATUS.OK, body: { articles: [] } },
    [`GET ${PAGE}/records`]: { status: HTTP_STATUS.OK, body: { records: [] } },
    [`GET ${PAGE}/contacts`]: { status: HTTP_STATUS.OK, body: { contacts: [] } },
  };
}

async function circuitTable(): Promise<HTMLElement> {
  return await screen.findByRole('table', { name: 'Circuits' });
}

describe('the circuit table on a client page', () => {
  it('lists each service with its speeds each way, leaving unmeasured cells blank', async () => {
    fakeApi(clientRoutes([quantum, backup]));
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    const rows = within(await circuitTable()).getAllByRole('row');
    expect(rows.map((row) => row.textContent)).toEqual([
      'ProviderReferenceBandwidthHand-offMonthlyContract endsSupportActions',
      // The contract's end is a stored day, written as the locale writes one.
      `QuantumQF-22011 Gbps / 100 MbpsRJ45 copper199.00${formatDay('2029-01-01')}555-0100`,
      'Starlink',
    ]);
    const audit = screen.getByRole('region', { name: 'Telecom audit summary' });
    expect(audit).toHaveTextContent('199.00/mo (2388.00/yr) · 1 unpriced');
    expect(audit).toHaveTextContent('1 Gbps / 100 Mbps');

    const saved: { blob: Blob; name: string }[] = [];
    vi.spyOn(saveFile, 'saveBlob').mockImplementation((blob, name) => {
      saved.push({ blob, name });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Audit CSV' }));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe('acme-dental-telecom-audit.csv');
    expect(await saved[0]?.blob.text()).toContain('199.00,2388.00,19.90');
    const table = await circuitTable();
    expectGlyphActions(table, ['Edit Quantum', 'Remove Quantum']);
    expectCardPerRowOnPhone(table);
  });

  it('says so when the client has none', async () => {
    fakeApi(clientRoutes([]));
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    expect(await screen.findByText(/No circuits yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Circuits' })).toBeNull();
  });

  it('adds a circuit through the section, sending the speeds as numbers', async () => {
    const api = fakeApi({
      ...clientRoutes([]),
      [`POST ${PAGE}/circuits`]: { status: HTTP_STATUS.CREATED, body: { circuit: quantum } },
    });
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add circuit' }));
    const form = screen.getByRole('form', { name: 'Add circuit' });
    // A blank provider is refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText('Required')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(within(form).getByLabelText('Provider'), { target: { value: 'Quantum' } });
    fireEvent.change(within(form).getByLabelText('Download (Mbps)'), {
      target: { value: '1000' },
    });
    fireEvent.change(within(form).getByLabelText('Hand-off'), {
      target: { value: 'RJ45 copper' },
    });
    fireEvent.change(within(form).getByLabelText('Monthly cost'), {
      target: { value: '199.50' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        provider: 'Quantum',
        reference: '',
        bandwidthDownMbps: 1000,
        bandwidthUpMbps: null,
        handoff: 'RJ45 copper',
        aEnd: '',
        zEnd: '',
        supportPhone: '',
        accountNumber: '',
        monthlyCostCents: 19_950,
        contractStart: '',
        contractEnd: '',
        notes: '',
      });
    });
  });

  it('edits a row in a sheet that starts from what the row says', async () => {
    const api = fakeApi({
      ...clientRoutes([quantum]),
      [`PATCH /api/circuits/${quantum.id}`]: {
        status: HTTP_STATUS.OK,
        body: { circuit: { ...quantum, reference: 'QF-2202' } },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    fireEvent.click(within(await circuitTable()).getByRole('button', { name: 'Edit Quantum' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Quantum' });
    const reference = within(dialog).getByLabelText('Circuit reference');
    expect(reference).toHaveValue('QF-2201');
    expect(within(dialog).getByLabelText('Download (Mbps)')).toHaveValue('1000');
    fireEvent.change(reference, { target: { value: 'QF-2202' } });
    fireEvent.submit(within(dialog).getByRole('form', { name: 'Save circuit' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        provider: 'Quantum',
        reference: 'QF-2202',
        bandwidthDownMbps: 1000,
        bandwidthUpMbps: 100,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('removes a row after a confirm that says the links keep their addresses', async () => {
    const api = fakeApi({
      ...clientRoutes([quantum]),
      [`DELETE /api/circuits/${quantum.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    fireEvent.click(within(await circuitTable()).getByRole('button', { name: 'Remove Quantum' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Quantum?' });
    expect(dialog).toHaveTextContent('keep their own addresses');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
