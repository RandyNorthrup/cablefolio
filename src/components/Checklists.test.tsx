// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { CHECKLIST_IDS, commissioningSummary, handoverSummary } from '../test-utils/checklists.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS } from '../test-utils/fixtures.ts';
import { Checklists } from './Checklists.tsx';

// The property page's checklist rows: each links to its page with its
// progress and template, a finished one is marked, and there is a word for
// having none.

const LIST = `GET /api/properties/${IDS.property}/checklists`;

function renderList(routes: Record<string, FakeHandler>) {
  fakeApi(routes);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Checklists propertyId={IDS.property} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Checklists', () => {
  it('lists each checklist with its progress, template, and maker, marking a complete one', async () => {
    renderList({
      [LIST]: {
        status: HTTP_STATUS.OK,
        body: {
          checklists: [
            commissioningSummary,
            { ...handoverSummary, signedOffAt: '2026-09-06T17:00:00.000Z' },
          ],
        },
      },
    });
    const list = await screen.findByRole('list', { name: 'Checklists' });
    const rows = within(list).getAllByRole('link');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('href', `/checklists/${CHECKLIST_IDS.commissioning}`);
    expect(rows[0]).toHaveTextContent('Commissioning');
    expect(rows[0]).toHaveTextContent('1 of 3 done');
    expect(rows[0]).toHaveTextContent('by Randy N');
    expect(rows[0]).not.toHaveTextContent('Complete');
    expect(rows[0]?.querySelector('[data-icon="file-text"]')).not.toBeNull();
    // The finished handover says so, names its maker by username, and carries the check.
    expect(rows[1]).toHaveTextContent('Handover');
    expect(rows[1]).toHaveTextContent('Handover · Complete · Signed off · by sam');
    expect(rows[0]).not.toHaveTextContent('Signed off');
    // One of its four steps was set aside as N/A: it drops out of the figure and is named.
    expect(rows[1]).toHaveTextContent('3 of 3 done · 1 N/A');
    expect(rows[1]).not.toHaveTextContent('4 of 4 done');
    expect(rows[1]?.querySelector('[data-icon="check"]')).not.toBeNull();
  });

  it('says when there are none, and reports a list that could not be loaded', async () => {
    renderList({ [LIST]: { status: HTTP_STATUS.OK, body: { checklists: [] } } });
    expect(await screen.findByText(/No checklists yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
    renderList({ [LIST]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/checklists/u);
  });
});
