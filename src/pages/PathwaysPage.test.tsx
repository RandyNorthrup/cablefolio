// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, IDS, property, propertyPath } from '../test-utils/fixtures.ts';
import type { PathwayView } from '../../shared/schemas/pathway.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-01T00:00:00.000Z';

function pathway(overrides: Partial<PathwayView>): PathwayView {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    propertyId: IDS.property,
    name: 'Riser A',
    kind: 'conduit',
    capacity: 2,
    tradeSize: '1 in EMT',
    notes: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    runs: [{ dropId: IDS.drop, cableId: 'CBL-0001', label: 'D-01' }],
    ...overrides,
  };
}

function routes(pathways: PathwayView[]) {
  return {
    ...baseRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [], path: propertyPath },
    },
    [`GET /api/properties/${IDS.property}/pathways`]: {
      status: HTTP_STATUS.OK,
      body: { pathways },
    },
  };
}

/** Open a pathway's row in place, by the count its runs are folded under. */
async function openRuns(count: string): Promise<HTMLDetailsElement> {
  const summary = await screen.findByText(count, { selector: 'summary' });
  const fold = summary.closest('details')!;
  expect(fold.open).toBe(false);
  fireEvent.click(summary);
  expect(fold.open).toBe(true);
  return fold;
}

describe('PathwaysPage', () => {
  it('lists a pathway with its fill and the runs threaded through it', async () => {
    fakeApi(routes([pathway({})]));
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Pathways for Clinic' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Riser A')).toBeInTheDocument();
    // The fill and the trade size read as one line.
    expect(screen.getByRole('list', { name: 'Pathways' })).toHaveTextContent(
      '1 of 2 cables · 1 in EMT',
    );
    await openRuns('1 cable run');
    const runs = screen.getByRole('list', { name: 'Runs in Riser A' });
    expect(within(runs).getByText('CBL-0001 · D-01')).toBeInTheDocument();
    // Under capacity: the card itself carries no over-capacity flag.
    expect(screen.getByRole('list', { name: 'Pathways' })).not.toHaveTextContent('over capacity');
  });

  it('opens a pathway in place, leaving the others folded under their counts', async () => {
    const other = pathway({
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Tray B',
      kind: 'tray',
      runs: [
        { dropId: IDS.connection, cableId: 'CBL-0002', label: 'D-02' },
        { dropId: IDS.powerFeed, cableId: 'CBL-0003', label: 'D-03' },
      ],
    });
    fakeApi(routes([pathway({}), other]));
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    const list = await screen.findByRole('list', { name: 'Pathways' });
    const folds = [...list.querySelectorAll('details')];
    expect(folds.map((fold) => fold.querySelector('summary')?.textContent)).toEqual([
      '1 cable run',
      '2 cable runs',
    ]);
    // What a row holds waits until it is opened: a site with thirty conduits is
    // a list of thirty rows.
    expect(screen.getByRole('list', { name: 'Runs in Riser A' })).not.toBeVisible();
    expect(screen.getByRole('list', { name: 'Runs in Tray B' })).not.toBeVisible();
    const opened = await openRuns('2 cable runs');
    expect(opened).toBe(folds[1]);
    // It opens on the same page, in its own row, and the other stays shut.
    const runs = within(opened).getByRole('list', { name: 'Runs in Tray B' });
    expect(runs).toBeVisible();
    expect(
      within(runs)
        .getAllByRole('listitem')
        .map((run) => run.textContent),
    ).toEqual(['CBL-0002 · D-02', 'CBL-0003 · D-03']);
    expect(folds[0]?.open).toBe(false);
    expect(screen.getByRole('list', { name: 'Runs in Riser A' })).not.toBeVisible();
    // The property's own run, not in this tray yet, is offered to it here.
    expect(
      await within(opened).findByRole('group', { name: 'Add a run to Tray B' }),
    ).toBeInTheDocument();
  });

  it('flags a pathway over its capacity', async () => {
    fakeApi(
      routes([
        pathway({
          capacity: 1,
          runs: [
            { dropId: IDS.drop, cableId: 'CBL-0001', label: 'D-01' },
            { dropId: IDS.connection, cableId: 'CBL-0002', label: 'D-02' },
          ],
        }),
      ]),
    );
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    // On the row itself: the page's introduction says "over capacity" too.
    const list = await screen.findByRole('list', { name: 'Pathways' });
    expect(list).toHaveTextContent('2 of 1 cable · 1 in EMT · over capacity');
  });

  it('adds a run, removes a run, and edits a pathway from a card', async () => {
    const view = pathway({ capacity: 4 });
    const api = fakeApi({
      ...routes([view]),
      [`POST /api/pathways/${view.id}/runs`]: {
        status: HTTP_STATUS.OK,
        body: { pathway: view },
      },
      [`DELETE /api/pathways/${view.id}/runs/${IDS.drop}`]: {
        status: HTTP_STATUS.OK,
        body: { pathway: { ...view, runs: [] } },
      },
      [`PATCH /api/pathways/${view.id}`]: {
        status: HTTP_STATUS.OK,
        body: { pathway: view },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    await screen.findByText('Riser A');

    // The tree's run (D-01) is already in the pathway, so the picker offers the
    // rest; there is none, so no picker — remove the one that is in it instead.
    await openRuns('1 cable run');
    const runs = screen.getByRole('list', { name: 'Runs in Riser A' });
    fireEvent.click(
      within(runs).getByRole('button', { name: 'Take CBL-0001 · D-01 out of Riser A' }),
    );
    await waitFor(() => {
      expect(api.calls.some((entry) => entry.method === 'DELETE')).toBe(true);
    });

    // Edit the pathway through its sheet.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Riser A' }));
    fireEvent.change(screen.getByLabelText('Capacity (cables)'), { target: { value: '8' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save pathway' }));
    await waitFor(() => {
      expect(api.calls.find((entry) => entry.method === 'PATCH')?.body).toMatchObject({
        capacity: 8,
      });
    });
  });

  it('offers the property’s runs to an empty pathway, adds one, and removes the pathway', async () => {
    const empty = pathway({ runs: [], capacity: 0, tradeSize: '', notes: 'Shared with power' });
    const api = fakeApi({
      ...routes([empty]),
      [`POST /api/pathways/${empty.id}/runs`]: {
        status: HTTP_STATUS.OK,
        body: { pathway: pathway({ capacity: 0 }) },
      },
      [`DELETE /api/pathways/${empty.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    await screen.findByText('Riser A');
    // Nothing is folded away while it is empty: the row offers its first run as it stands.
    expect(screen.queryByText('0 cable runs')).not.toBeInTheDocument();
    expect(screen.getByText('No runs in this pathway yet.')).toBeVisible();
    expect(screen.getByText('Shared with power')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Pathways' })).not.toHaveTextContent('1 in EMT');
    expect(screen.getByRole('list', { name: 'Pathways' })).toHaveTextContent('0 cables');
    // The picker appears once the client's tree, which names the runs, has arrived.
    const add = await screen.findByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Add a run'), { target: { value: IDS.drop } });
    fireEvent.click(add);
    await waitFor(() => {
      expect(api.calls.find((entry) => entry.method === 'POST')?.body).toEqual({
        dropId: IDS.drop,
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Riser A' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Riser A?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((entry) => entry.method === 'DELETE')).toBe(true);
    });
  });

  it('fills the meter for a pathway without a ceiling and names a run with no cable ID by its label', async () => {
    fakeApi(
      routes([
        pathway({ capacity: 0, runs: [{ dropId: IDS.connection, cableId: '', label: 'D-02' }] }),
      ]),
    );
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    await screen.findByText('Riser A');
    await openRuns('1 cable run');
    const runs = screen.getByRole('list', { name: 'Runs in Riser A' });
    expect(within(runs).getByText('D-02')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Pathways' });
    expect(list).toHaveTextContent('1 cable');
    expect(list).not.toHaveTextContent('over capacity');
    expect(list.querySelector('[data-over]')).toHaveStyle({ width: '100%' });
  });

  it('adds a pathway through the form', async () => {
    const api = fakeApi({
      ...routes([]),
      [`POST /api/properties/${IDS.property}/pathways`]: {
        status: HTTP_STATUS.CREATED,
        body: { pathway: pathway({ name: 'Tray B', kind: 'tray', runs: [] }) },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}/pathways`} />);
    await screen.findByRole('heading', { level: 1, name: 'Pathways for Clinic' });
    fireEvent.click(await screen.findByRole('button', { name: 'Add pathway' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Tray B' } });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'tray' } });
    fireEvent.change(screen.getByLabelText('Capacity (cables)'), { target: { value: '12' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add pathway' }));
    await waitFor(() => {
      expect(api.calls.find((entry) => entry.method === 'POST')?.body).toMatchObject({
        name: 'Tray B',
        kind: 'tray',
        capacity: 12,
      });
    });
  });
});
