// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { deliverScanToAudit } from '../scan/audit-hook.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS } from '../test-utils/fixtures.ts';
import { underPropertyRoutes } from '../test-utils/page-routes.ts';
import type { AuditNode, AuditState } from '../../shared/schemas/audit-walk.ts';

// The audit walk page: a walk not yet started offers to start; one under way
// lists what has not been seen this visit room by room, a check or a scanned
// label stamps a node (a scan through the same door a tag reader uses), and
// finishing says how many were seen and how many were not.

const STARTED = '2026-11-10T09:00:00.000Z';

function node(overrides: Partial<AuditNode>): AuditNode {
  return {
    type: 'item',
    id: IDS.switchItem,
    name: 'Core switch',
    roomId: IDS.room,
    roomName: 'Server room',
    verifiedAt: null,
    verifiedBy: '',
    ...overrides,
  };
}

const NODES: AuditNode[] = [
  node({ type: 'room', id: IDS.room, name: 'Server room' }),
  node({}),
  node({ id: IDS.ap, name: 'Lobby AP', verifiedAt: '2025-01-02T00:00:00.000Z', verifiedBy: 'Sam' }),
  // Seen this visit already.
  node({
    id: IDS.panel,
    name: 'Panel A',
    verifiedAt: '2026-11-10T09:05:00.000Z',
    verifiedBy: 'Randy',
  }),
];

function renderWalk(state: AuditState, extra: Record<string, FakeHandler> = {}) {
  const api = fakeApi({
    ...underPropertyRoutes(),
    [`GET /api/properties/${IDS.property}/audit-walk`]: { status: HTTP_STATUS.OK, body: state },
    ...extra,
  });
  render(<App initialPath={`/properties/${IDS.property}/audit`} />);
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AuditPage', () => {
  it('offers to start a walk on a property never audited, and lists nothing until then', async () => {
    const api = renderWalk(
      { audit: { startedAt: null, startedBy: '', finishedAt: null }, nodes: NODES },
      {
        [`POST /api/properties/${IDS.property}/audit-walk`]: {
          status: HTTP_STATUS.OK,
          body: { audit: { startedAt: STARTED, startedBy: 'Randy', finishedAt: null } },
        },
      },
    );
    const card = await screen.findByRole('region', { name: 'This visit' });
    expect(card).toHaveTextContent('This property has never been audited.');
    // The page's title is set as every page title is, not by a rule of its own.
    expect(
      screen.getByRole('heading', { level: 1, name: 'Audit walk' }).closest('[data-page-header]'),
    ).not.toBeNull();
    expect(screen.queryByRole('heading', { name: /Not yet seen/u })).toBeNull();
    expect(screen.queryByRole('heading', { name: /^Seen this visit/u })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Start audit' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        at: expect.any(String),
      });
    });
  });

  it('lists what is not yet seen by room, and stamps a row checked or a label scanned', async () => {
    const api = renderWalk(
      { audit: { startedAt: STARTED, startedBy: 'Randy', finishedAt: null }, nodes: NODES },
      {
        [`POST /api/properties/${IDS.property}/audit-walk/verify`]: (body) => ({
          status: HTTP_STATUS.OK,
          body: {
            node: node({
              id: (body as { nodeId: string }).nodeId,
              verifiedAt: '2026-11-10T09:10:00.000Z',
            }),
          },
        }),
      },
    );
    const card = await screen.findByRole('region', { name: 'This visit' });
    expect(card).toHaveTextContent('1 of 4 seen this visit');
    const room = screen.getByRole('region', { name: 'Server room' });
    const rows = within(room).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Server room'),
      expect.stringContaining('Core switchdevice · Never verified'),
      expect.stringContaining('Lobby APdevice · Last verified'),
    ]);
    // Seen this visit is not in the list to check.
    expect(within(room).queryByText('Panel A')).toBeNull();
    expect(screen.getByRole('list', { name: 'Seen this visit' })).toHaveTextContent('Panel A');

    fireEvent.click(within(room).getByRole('button', { name: 'Seen: Core switch' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST').map((call) => call.body)).toEqual([
        { nodeType: 'item', nodeId: IDS.switchItem, at: expect.any(String) },
      ]);
    });
    // A tag reader hands over a path; one of this property's is taken and stamped.
    let taken = false;
    act(() => {
      taken = deliverScanToAudit(`/items/${IDS.ap}`);
    });
    expect(taken).toBe(true);
    expect(await screen.findByText('Seen: Lobby AP')).toBeInTheDocument();
    // One that is not, is left for the reader to deal with.
    expect(deliverScanToAudit(`/items/${IDS.owner}`)).toBe(false);
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(2);
    });
  });

  it('lists what has been seen this visit, the newest first, each with its room', async () => {
    renderWalk({
      audit: { startedAt: STARTED, startedBy: 'Randy', finishedAt: null },
      nodes: [
        ...NODES,
        node({
          id: IDS.ups,
          name: 'UPS 1',
          roomName: 'Basement',
          verifiedAt: '2026-11-10T09:20:00.000Z',
          verifiedBy: 'Randy',
        }),
      ],
    });
    const panel = await screen.findByRole('region', { name: /^Seen this visit/u });
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent(
      /^Seen this visit\s*2$/u,
    );
    const rows = within(panel).getAllByRole('listitem');
    // The access point's stamp is from an earlier visit, so it is not here.
    expect(rows.map((row) => row.textContent)).toEqual([
      'UPS 1 (Basement)',
      'Panel A (Server room)',
    ]);
    // It is a record of the walk: nothing in it is pressed.
    expect(within(panel).queryByRole('button')).toBeNull();
  });

  it('says how to begin while nothing has been seen, and what is left once everything has', async () => {
    const startedNow = { startedAt: STARTED, startedBy: 'Randy', finishedAt: null };
    let nodes: AuditNode[] = [node({})];
    const state = (): { status: number; body: AuditState } => ({
      status: HTTP_STATUS.OK,
      body: { audit: startedNow, nodes },
    });
    renderWalk(state().body, {
      [`GET /api/properties/${IDS.property}/audit-walk`]: state,
      [`POST /api/properties/${IDS.property}/audit-walk/verify`]: () => {
        const seen = node({ verifiedAt: '2026-11-10T09:10:00.000Z', verifiedBy: 'Randy' });
        nodes = [seen];
        return { status: HTTP_STATUS.OK, body: { node: seen } };
      },
    });
    const panel = await screen.findByRole('region', { name: /^Seen this visit/u });
    expect(panel).toHaveTextContent('Nothing yet — scan a label or check a row as you pass it.');
    expect(within(panel).queryByRole('list')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Seen: Core switch' }));
    // The row crosses from one panel to the other.
    expect(await within(panel).findByRole('listitem')).toHaveTextContent(
      'Core switch (Server room)',
    );
    const left = screen.getByRole('region', { name: /^Not yet seen this visit/u });
    expect(left).toHaveTextContent('Everything has been seen this visit');
    expect(within(left).queryByRole('button', { name: /^Seen: /u })).toBeNull();
  });

  it('finishes after a confirm that says what was and was not seen', async () => {
    const api = renderWalk(
      { audit: { startedAt: STARTED, startedBy: 'Randy', finishedAt: null }, nodes: NODES },
      {
        [`POST /api/properties/${IDS.property}/audit-walk/finish`]: {
          status: HTTP_STATUS.OK,
          body: {
            audit: {
              startedAt: STARTED,
              startedBy: 'Randy',
              finishedAt: '2026-11-10T10:00:00.000Z',
            },
          },
        },
      },
    );
    const card = await screen.findByRole('region', { name: 'This visit' });
    fireEvent.click(within(card).getByRole('button', { name: 'Finish audit' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Finish the audit?' });
    expect(confirm).toHaveTextContent('1 seen, 3 not seen this visit.');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Finish audit' }));
    expect(await screen.findByText('Audit finished: 1 seen, 3 not seen.')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/audit-walk/finish'))).toBe(true);
  });
});
