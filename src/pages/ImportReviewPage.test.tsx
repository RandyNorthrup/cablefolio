// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { baseRoutes, IDS } from '../test-utils/fixtures.ts';
import type {
  ImportBatch,
  ImportBatchPage,
  ImportDecision,
  ImportQueueRow,
} from '../../shared/schemas/import-batch.ts';

// The import review queue's page: where every row stands, what a proposed
// change would set (a sealed field named, never shown), and the decisions — a
// row, a selection, or everything waiting — made with the mouse or entirely
// from the keyboard.

afterEach(() => {
  vi.unstubAllGlobals();
});

const BATCH_ID = '77777777-7777-4777-8777-777777777777';
const ROW_IDS = [
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222',
  'a3333333-3333-4333-8333-333333333333',
] as const;
const AT = '2026-11-13T10:00:00.000Z';

const batch: ImportBatch = {
  id: BATCH_ID,
  clientId: IDS.client,
  clientName: 'Acme Dental',
  propertyId: null,
  propertyName: '',
  source: 'bitwarden-json',
  fileName: 'vault.json',
  asOf: '2026-11-01',
  createdAt: AT,
  createdByName: 'Nora',
  counts: { pending: 3, accepted: 0, rejected: 0, same: 1, skipped: 1, changes: 1, total: 5 },
};

function row(index: 0 | 1 | 2, overrides: Partial<ImportQueueRow>): ImportQueueRow {
  return {
    id: ROW_IDS[index],
    position: index,
    kind: 'vault',
    action: 'create',
    state: 'pending',
    targetId: IDS.switchItem,
    label: `Login ${String(index + 1)}`,
    detail: 'admin · Other',
    changes: [],
    exists: true,
    decidedAt: null,
    decidedByName: '',
    ...overrides,
  };
}

const rows: ImportQueueRow[] = [
  row(0, { kind: 'item', label: 'Core switch', detail: 'Server closet · 10.0.0.2' }),
  row(1, {
    action: 'change',
    label: 'ISP portal',
    changes: [
      { key: 'password', label: 'Password', before: '', after: '', secret: true },
      { key: 'category', label: 'Category', before: 'Other', after: 'ISP portal', secret: false },
    ],
  }),
  row(2, { label: 'Router admin' }),
];

function page(overrides: Partial<ImportBatchPage> = {}): ImportBatchPage {
  return { batch, rows, matching: rows.length, nextOffset: null, ...overrides };
}

function routes(onDecide: (body: ImportDecision) => unknown) {
  return {
    ...baseRoutes(),
    [`GET /api/imports/${BATCH_ID}?filter=pending&offset=0`]: {
      status: HTTP_STATUS.OK,
      body: page(),
    },
    [`POST /api/imports/${BATCH_ID}/decide`]: (body: unknown) => ({
      status: HTTP_STATUS.OK,
      body: onDecide(body as ImportDecision),
    }),
  };
}

const counts = batch.counts;

async function open() {
  render(<App initialPath={`/imports/${BATCH_ID}`} />);
  expect(
    await screen.findByRole('heading', { level: 1, name: /Review: Bitwarden \(JSON\)/u }),
  ).toBeInTheDocument();
  return screen.getByRole('grid', { name: 'Imported rows' });
}

/** The keys the help panel lists, each with what it does. */
function shortcuts(): string[] {
  const panel = screen.getByRole('note', { name: 'Keyboard shortcuts' });
  return within(panel)
    .getAllByRole('term')
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent ?? ''}`);
}

/** The filters over the rows, as they read, the one in force marked. */
function standingFilters(): string[] {
  return within(screen.getByRole('group', { name: 'Where the rows stand' }))
    .getAllByRole('button')
    .map(
      (button) =>
        `${button.textContent}${button.getAttribute('aria-pressed') === 'true' ? ' (pressed)' : ''}`,
    );
}

/** The page open on its three rows, with every decision it sends kept, each settling what it names. */
async function openDeciding() {
  const decided: ImportDecision[] = [];
  fakeApi(
    routes((body) => {
      decided.push(body);
      return { decided: body.rowIds?.length ?? 0, refused: [], remaining: 1, counts };
    }),
  );
  return { decided, grid: await open() };
}

describe('ImportReviewPage', () => {
  it('says where the rows stand and what a proposed change would set, never a sealed value', async () => {
    fakeApi(routes(() => ({ decided: 0, refused: [], remaining: 3, counts })));
    const grid = await open();
    // Each standing is a filter with its count; one no row has come to is left out.
    expect(standingFilters()).toEqual([
      'To review · 3 (pressed)',
      'Already recorded · 1',
      'Skipped · 1',
      'All · 5',
    ]);
    // Of the three to review, one is a change to a record that is already there.
    expect(screen.getByText('1 proposed change')).toBeInTheDocument();
    expect(within(grid).getAllByRole('row')).toHaveLength(3);
    const change = screen.getByLabelText('What would change on ISP portal');
    expect(change).toHaveTextContent('Password differs (sealed; shown only on reveal)');
    expect(change).toHaveTextContent('CategoryOtherISP portal');
    expect(screen.getByText('vault.json')).toBeInTheDocument();
  });

  it('accepts one row with its button, and a selection with the keyboard', async () => {
    const { decided, grid } = await openDeciding();
    fireEvent.click(screen.getByRole('button', { name: 'Accept Core switch' }));
    await waitFor(() => {
      expect(decided).toEqual([{ decision: 'accept', rowIds: [ROW_IDS[0]], all: false }]);
    });
    // Down to the second row, select it and the third, reject both with R.
    const [first] = within(grid).getAllByRole('row');
    first?.focus();
    fireEvent.keyDown(grid, { key: 'j' });
    fireEvent.keyDown(grid, { key: ' ' });
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: ' ' });
    expect(screen.getByRole('group', { name: 'Selected rows' })).toHaveTextContent(
      '2 rows selected',
    );
    fireEvent.keyDown(grid, { key: 'r' });
    await waitFor(() => {
      expect(decided.at(-1)).toEqual({
        decision: 'reject',
        rowIds: [ROW_IDS[1], ROW_IDS[2]],
        all: false,
      });
    });
  });

  it('accepts everything waiting a request at a time, and stops when a request settles nothing', async () => {
    const decided: ImportDecision[] = [];
    const replies = [
      { decided: 2, refused: [], remaining: 1, counts },
      {
        decided: 0,
        refused: [
          {
            rowId: ROW_IDS[2],
            label: 'Router admin',
            reason: 'Router admin has been removed since the import',
          },
        ],
        remaining: 1,
        counts,
      },
    ];
    fakeApi(
      routes((body) => {
        decided.push(body);
        return replies.shift() ?? replies[0];
      }),
    );
    const grid = await open();
    fireEvent.keyDown(grid, { key: 'A', shiftKey: true });
    expect(await screen.findByText(/1 row was not decided/u)).toBeInTheDocument();
    expect(screen.getByText(/Router admin has been removed since the import/u)).toBeInTheDocument();
    expect(decided).toEqual([
      { decision: 'accept', all: true },
      { decision: 'accept', all: true },
    ]);
  });

  it('asks before rejecting everything, and shows an empty queue as done', async () => {
    const decided: ImportDecision[] = [];
    const settled: ImportBatch = {
      ...batch,
      counts: { ...counts, pending: 0, rejected: 3, changes: 0 },
    };
    fakeApi({
      ...routes((body) => {
        decided.push(body);
        return { decided: 3, refused: [], remaining: 0, counts: settled.counts };
      }),
      [`GET /api/imports/${BATCH_ID}?filter=pending&offset=0`]: () => ({
        status: HTTP_STATUS.OK,
        body: decided.length === 0 ? page() : page({ batch: settled, rows: [], matching: 0 }),
      }),
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Reject all' }));
    const sheet = await screen.findByRole('dialog', { name: 'Reject all 3 waiting rows?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Reject all' }));
    await waitFor(() => {
      expect(decided).toEqual([{ decision: 'reject', all: true }]);
    });
    expect(await screen.findByText('Nothing left to review.')).toBeInTheDocument();
    // Both bulk decisions go with the last waiting row; the rows are under their filters.
    expect(screen.queryByRole('button', { name: 'Reject all' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Accept all/u })).toBeNull();
    expect(standingFilters()).toEqual([
      'To review · 0 (pressed)',
      'Rejected · 3',
      'Already recorded · 1',
      'Skipped · 1',
      'All · 5',
    ]);
  });
});

describe('ImportReviewPage, the filter and the keys', () => {
  it('filters the rows by where they stand, dropping the selection, and says when a filter is empty', async () => {
    const api = fakeApi({
      ...routes(() => ({ decided: 0, refused: [], remaining: 3, counts })),
      [`GET /api/imports/${BATCH_ID}?filter=skipped&offset=0`]: {
        status: HTTP_STATUS.OK,
        body: page({
          rows: [row(0, { label: 'Printer', action: 'skip', state: 'none', targetId: '' })],
          matching: 1,
        }),
      },
      [`GET /api/imports/${BATCH_ID}?filter=same&offset=0`]: {
        status: HTTP_STATUS.OK,
        body: page({ rows: [], matching: 0 }),
      },
    });
    const grid = await open();
    fireEvent.keyDown(grid, { key: 'x' });
    expect(screen.getByRole('group', { name: 'Selected rows' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skipped · 1' }));
    expect(await screen.findByRole('row', { name: 'Vault entry Printer: Skipped' })).toBeVisible();
    expect(screen.queryByRole('row', { name: /Core switch/u })).toBeNull();
    // Rows no longer on screen are not left selected for the next key to decide.
    expect(screen.queryByRole('group', { name: 'Selected rows' })).toBeNull();
    expect(standingFilters()).toContain('Skipped · 1 (pressed)');
    expect(api.calls.map((call) => call.path)).toContain(
      `/api/imports/${BATCH_ID}?filter=skipped&offset=0`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Already recorded · 1' }));
    expect(await screen.findByText('No rows here.')).toBeInTheDocument();
  });

  it('lists its keyboard shortcuts behind the help beside the heading', async () => {
    fakeApi(routes(() => ({ decided: 0, refused: [], remaining: 3, counts })));
    await open();
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Help: Keyboard shortcuts' }));
    expect(shortcuts()).toEqual([
      'J: Next row (or the down arrow)',
      'K: Previous row (or the up arrow)',
      'A: Accept the row, or the rows selected',
      'R: Reject the row, or the rows selected',
      'Space: Select the row',
      'X: Select every row on the page still waiting',
      'Shift+A: Accept everything waiting',
    ]);
  });

  it('offers a field seat the rows and the keys that move, and no way to decide', async () => {
    const decided: unknown[] = [];
    fakeApi({
      ...routes((body) => {
        decided.push(body);
        return { decided: 0, refused: [], remaining: 3, counts };
      }),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
    });
    const grid = await open();
    expectNotOffered(['Reject all', /^Accept/u, /^Reject/u]);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Help: Keyboard shortcuts' }));
    expect(shortcuts()).toEqual([
      'J: Next row (or the down arrow)',
      'K: Previous row (or the up arrow)',
    ]);
    const all = within(grid).getAllByRole('row');
    all[0]?.focus();
    fireEvent.keyDown(grid, { key: 'j' });
    expect(document.activeElement).toBe(all[1]);
    for (const key of ['a', 'r', ' ', 'x']) {
      fireEvent.keyDown(grid, { key });
    }
    fireEvent.keyDown(grid, { key: 'A', shiftKey: true });
    expect(screen.queryByRole('group', { name: 'Selected rows' })).toBeNull();
    expect(decided).toEqual([]);
  });
});

describe('ImportReviewPage, every way a row can stand', () => {
  const more = (n: number, overrides: Partial<ImportQueueRow>): ImportQueueRow => ({
    ...row(0, overrides),
    id: `b${String(n).padStart(7, '0')}-1111-4111-8111-111111111111`,
    position: n,
  });
  const wide: ImportBatch = {
    ...batch,
    clientId: null,
    clientName: '',
    source: 'hudu-export',
    fileName: '',
    createdByName: '',
    counts: { pending: 2, accepted: 2, rejected: 1, same: 1, skipped: 1, changes: 0, total: 7 },
  };
  const standings: ImportQueueRow[] = [
    more(0, { kind: 'client', label: 'Acme Dental', targetId: IDS.client }),
    more(1, {
      kind: 'article',
      label: 'Onboarding',
      state: 'accepted',
      decidedAt: AT,
      decidedByName: 'Nora',
    }),
    more(2, {
      kind: 'vlan',
      label: 'Voice',
      action: 'change',
      state: 'accepted',
      exists: false,
      decidedAt: AT,
      changes: [{ key: 'name', label: 'Name', before: 'Phones', after: 'Voice', secret: false }],
    }),
    more(3, { kind: 'attachment', label: 'photo.jpg', state: 'rejected', decidedAt: AT }),
    more(4, { kind: 'contact', label: 'Sam', action: 'same', state: 'none' }),
    more(5, { kind: 'item', label: '', action: 'skip', state: 'none', targetId: '', detail: '' }),
    more(6, {
      kind: 'record',
      label: 'acme.example',
      action: 'change',
      detail: '',
      changes: [{ key: 'notes', label: 'Notes', before: '', after: 'Renewed', secret: false }],
    }),
  ];

  it('says how each row stands, links the records that have a page, and pages a long batch', async () => {
    fakeApi({
      ...baseRoutes(),
      [`GET /api/imports/${BATCH_ID}?filter=pending&offset=0`]: {
        status: HTTP_STATUS.OK,
        body: { batch: wide, rows: standings, matching: 250, nextOffset: 100 },
      },
      [`GET /api/imports/${BATCH_ID}?filter=pending&offset=100`]: {
        status: HTTP_STATUS.OK,
        body: {
          batch: wide,
          rows: [more(100, { label: 'Page two row' })],
          matching: 250,
          nextOffset: null,
        },
      },
    });
    render(<App initialPath={`/imports/${BATCH_ID}`} />);
    const grid = await screen.findByRole('grid', { name: 'Imported rows' });
    expect(screen.getByText('Pasted text')).toBeInTheDocument();
    expect(screen.getByText('An account-wide migration')).toBeInTheDocument();
    expect(screen.getByText(/Started by someone/u)).toBeInTheDocument();
    expect(standingFilters()).toEqual([
      'To review · 2 (pressed)',
      'Verified · 2',
      'Rejected · 1',
      'Already recorded · 1',
      'Skipped · 1',
      'All · 7',
    ]);
    // Nothing in this batch proposes a change, so the line above the rows says none.
    expect(screen.queryByText(/^\d+ proposed changes?$/u)).toBeNull();
    const labels = within(grid)
      .getAllByRole('row')
      .map((entry) => entry.getAttribute('aria-label'));
    expect(labels).toEqual([
      'Client Acme Dental: New',
      'Article Onboarding: Verified',
      'VLAN Voice: Change applied',
      'File photo.jpg: Rejected',
      'Contact Sam: Already recorded',
      'Device Row 6: Skipped',
      'Record acme.example: Change proposed',
    ]);
    expect(within(grid).getByRole('link', { name: 'Acme Dental' })).toBeInTheDocument();
    expect(within(grid).getByRole('link', { name: 'Onboarding' })).toBeInTheDocument();
    expect(within(grid).getByRole('link', { name: 'photo.jpg' })).toHaveAttribute(
      'href',
      `/api/attachments/${IDS.switchItem}/file`,
    );
    expect(within(grid).queryByRole('link', { name: 'Voice' })).toBeNull();
    expect(within(grid).queryByRole('link', { name: 'Sam' })).toBeNull();
    expect(screen.getByText(/Verified by Nora/u)).toBeInTheDocument();
    expect(screen.getByText(/Change applied by someone/u)).toHaveTextContent(/removed since$/u);
    expect(screen.getByLabelText('What would change on acme.example')).toHaveTextContent(
      'NotesemptyRenewed',
    );
    expect(screen.getByText('Rows 1–7 of 250')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Rows 101–101 of 250')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('Rows 1–7 of 250')).toBeInTheDocument();
  });

  it('acts on no key over a decided row, ignores a modified key, and offers nothing when none waits', async () => {
    const decided: unknown[] = [];
    const settled = standings.filter((entry) => entry.state !== 'pending');
    fakeApi({
      ...baseRoutes(),
      [`GET /api/imports/${BATCH_ID}?filter=pending&offset=0`]: {
        status: HTTP_STATUS.OK,
        body: {
          batch: { ...wide, counts: { ...wide.counts, pending: 0 } },
          rows: settled,
          matching: settled.length,
          nextOffset: null,
        },
      },
      [`POST /api/imports/${BATCH_ID}/decide`]: (body: unknown) => {
        decided.push(body);
        return { status: HTTP_STATUS.OK, body: { decided: 0, refused: [], remaining: 0, counts } };
      },
    });
    render(<App initialPath={`/imports/${BATCH_ID}`} />);
    const grid = await screen.findByRole('grid', { name: 'Imported rows' });
    expect(screen.queryByRole('button', { name: /Accept all/u })).toBeNull();
    for (const key of ['a', 'r', ' ', 'x', 'q']) {
      fireEvent.keyDown(grid, { key });
    }
    fireEvent.keyDown(grid, { key: 'A', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'a', ctrlKey: true });
    expect(screen.queryByRole('group', { name: 'Selected rows' })).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(decided).toEqual([]);
  });
});

describe('ImportReviewPage, moving and selecting', () => {
  it('moves to either end, selects the page with X, and decides a selection with its buttons', async () => {
    const { decided, grid } = await openDeciding();
    const all = within(grid).getAllByRole('row');
    all[0]?.focus();
    fireEvent.keyDown(grid, { key: 'End' });
    expect(document.activeElement).toBe(all[2]);
    fireEvent.keyDown(grid, { key: 'k' });
    expect(document.activeElement).toBe(all[1]);
    fireEvent.keyDown(grid, { key: 'Home' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(all[0]);
    fireEvent.keyDown(grid, { key: 'x' });
    const group = screen.getByRole('group', { name: 'Selected rows' });
    expect(group).toHaveTextContent('3 rows selected');
    fireEvent.keyDown(grid, { key: ' ' });
    expect(group).toHaveTextContent('2 rows selected');
    fireEvent.click(within(group).getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('group', { name: 'Selected rows' })).toBeNull();
    const pick = screen.getByRole('checkbox', { name: 'Select Router admin' });
    fireEvent.click(pick);
    fireEvent.click(pick);
    expect(screen.queryByRole('group', { name: 'Selected rows' })).toBeNull();
    fireEvent.click(pick);
    fireEvent.click(screen.getByRole('button', { name: 'Accept selected' }));
    await waitFor(() => {
      expect(decided).toEqual([{ decision: 'accept', rowIds: [ROW_IDS[2]], all: false }]);
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select ISP portal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject selected' }));
    await waitFor(() => {
      expect(decided.at(-1)).toEqual({ decision: 'reject', rowIds: [ROW_IDS[1]], all: false });
    });
    fireEvent.keyDown(grid, { key: 'a' });
    await waitFor(() => {
      expect(decided.at(-1)).toEqual({ decision: 'accept', rowIds: [ROW_IDS[0]], all: false });
    });
  });

  it('says why a bulk decision stopped, lets a refusal be dismissed, and keeps everything when the sheet is canceled', async () => {
    let fail = true;
    const refusal = {
      decided: 0,
      refused: [{ rowId: ROW_IDS[0], label: 'Core switch', reason: 'It holds a photo' }],
      remaining: 3,
      counts,
    };
    fakeApi({
      ...routes(() => refusal),
      [`POST /api/imports/${BATCH_ID}/decide`]: () =>
        fail
          ? {
              status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
              body: { error: 'internal', message: 'The decision could not be saved' },
            }
          : { status: HTTP_STATUS.OK, body: refusal },
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Accept all 3' }));
    expect(await screen.findByText(/The decision could not be saved/u)).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Accept Core switch' }));
    expect(await screen.findByText(/It holds a photo/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/It holds a photo/u)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reject all' }));
    const sheet = await screen.findByRole('dialog', { name: 'Reject all 3 waiting rows?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
