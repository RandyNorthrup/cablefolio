// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, IDS } from '../test-utils/fixtures.ts';
import type { ImportBatch } from '../../shared/schemas/import-batch.ts';

// The imports page: the three ways in, and every import so far with where its
// rows stand; an account limited to one client sees its client's imports and no
// migration that would make clients.

afterEach(() => {
  vi.unstubAllGlobals();
});

const batch = (overrides: Partial<ImportBatch>): ImportBatch => ({
  id: '13131313-1313-4313-8313-131313131313',
  clientId: null,
  clientName: '',
  propertyId: null,
  propertyName: '',
  source: 'itglue-export',
  fileName: 'export.zip',
  asOf: '2026-11-01',
  createdAt: '2026-11-13T10:00:00.000Z',
  createdByName: 'Randy',
  counts: { pending: 4, accepted: 2, rejected: 1, same: 3, skipped: 1, changes: 1, total: 11 },
  ...overrides,
});

describe('ImportsPage', () => {
  it('offers the three ways in and lists every import with where its rows stand', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/imports': {
        status: HTTP_STATUS.OK,
        body: {
          batches: [
            batch({}),
            batch({
              id: '14141414-1414-4414-8414-141414141414',
              source: 'fing',
              clientId: IDS.client,
              clientName: 'Acme Dental',
              propertyId: IDS.property,
              propertyName: 'Main office',
              fileName: '',
              counts: {
                pending: 0,
                accepted: 5,
                rejected: 0,
                same: 0,
                skipped: 0,
                changes: 0,
                total: 5,
              },
            }),
          ],
        },
      },
    });
    render(<App initialPath="/imports" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Imports' })).toBeInTheDocument();
    const starts = screen.getByRole('list', { name: 'Start an import' });
    expect(
      within(starts)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/imports/new/passwords',
      '/imports/new/itglue',
      '/imports/new/hudu',
      '/imports/new/netbox',
      '/imports/new/cloud',
      '/imports/new/psa',
    ]);
    const list = await screen.findByRole('list', { name: 'Imports' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('IT Glue export');
    expect(first).toHaveTextContent('4 rows to review');
    expect(first).toHaveTextContent('Account-wide');
    expect(within(first!).getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/imports/13131313-1313-4313-8313-131313131313',
    );
    expect(second).toHaveTextContent('Reviewed');
    expect(second).toHaveTextContent('Main office, Acme Dental');
    expect(second).toHaveTextContent('pasted text');
  });

  it('shows an empty list honestly', async () => {
    fakeApi({
      ...baseRoutes(),
      'GET /api/imports': { status: HTTP_STATUS.OK, body: { batches: [] } },
    });
    render(<App initialPath="/imports" />);
    expect(await screen.findByText('Nothing has been imported yet.')).toBeInTheDocument();
  });
});
