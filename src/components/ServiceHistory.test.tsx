// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { ServiceHistory } from './ServiceHistory.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { ServiceEntry } from '../../shared/schemas/service-entry.ts';

// The "Service history" section of a device page: the entries newest first with
// what each was and who did it, Close on an open deficiency alone, Remove on
// every row, and a form whose kind decides the state it starts in.

const AT = '2026-09-15T09:00:00.000Z';
const LIST = `/api/items/${IDS.switchItem}/service`;

const visit: ServiceEntry = {
  id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  itemId: IDS.switchItem,
  kind: 'service',
  status: 'closed',
  occurredOn: '2026-09-01',
  summary: 'Firmware updated',
  notes: '',
  technician: 'Sam',
  userId: IDS.owner,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

const fault: ServiceEntry = {
  ...visit,
  id: 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  kind: 'deficiency',
  status: 'open',
  occurredOn: null,
  summary: 'Fan grinding',
  notes: 'Bearing on the way',
  technician: '',
};

function renderHistory(entries: readonly ServiceEntry[], routes: Record<string, FakeHandler> = {}) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [`GET ${LIST}`]: { status: HTTP_STATUS.OK, body: { entries } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <ServiceHistory itemId={IDS.switchItem} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ServiceHistory', () => {
  it('lists each entry with its kind, standing, day, and technician, offering Close on an open deficiency alone', async () => {
    renderHistory([fault, visit]);
    const rows = within(await screen.findByRole('list', { name: 'Service history' })).getAllByRole(
      'listitem',
    );
    expect(rows[0]).toHaveTextContent('Fan grindingOpenDeficiencyBearing on the way');
    expect(rows[1]).toHaveTextContent('Firmware updatedService visit · 2026-09-01 · Sam');
    expect(within(rows[0]!).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(rows[1]!).queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('says so when nothing is recorded yet', async () => {
    renderHistory([]);
    expect(
      await screen.findByText(
        /Nothing recorded yet — add a visit, an inspection, or a deficiency/u,
      ),
    ).toBeInTheDocument();
  });

  it('closes a deficiency and removes an entry', async () => {
    const api = renderHistory([fault], {
      [`PATCH /api/service/${fault.id}`]: {
        status: HTTP_STATUS.OK,
        body: { entry: { ...fault, status: 'closed' } },
      },
      [`DELETE /api/service/${fault.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        status: 'closed',
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Fan grinding' }));
    // A removal is asked about first.
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const ask = await screen.findByRole('dialog', { name: /Fan grinding/u });
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('records a visit as work already done when the kind is left as it is', async () => {
    const api = renderHistory([], {
      [`POST ${LIST}`]: { status: HTTP_STATUS.CREATED, body: { entry: fault } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Add entry' }));
    const form = screen.getByRole('form', { name: 'Add entry' });
    fireEvent.change(within(form).getByLabelText('Summary'), { target: { value: 'Yearly visit' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        kind: 'service',
        status: 'closed',
      });
    });
  });

  it('adds an entry whose state follows its kind, and sends the day only when given', async () => {
    const api = renderHistory([], {
      [`POST ${LIST}`]: { status: HTTP_STATUS.CREATED, body: { entry: fault } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Add entry' }));
    const form = screen.getByRole('form', { name: 'Add entry' });
    // A blank summary is refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText('A summary is needed')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    // A repair is work already done; a deficiency is still wrong.
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'repair' } });
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'deficiency' } });
    fireEvent.change(within(form).getByLabelText('Summary'), { target: { value: 'Fan grinding' } });
    fireEvent.change(within(form).getByLabelText('Date'), { target: { value: '2026-09-14' } });
    fireEvent.change(within(form).getByLabelText('Date'), { target: { value: '' } });
    fireEvent.change(within(form).getByLabelText('Who'), { target: { value: 'Sam' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        kind: 'deficiency',
        status: 'open',
        occurredOn: null,
        summary: 'Fan grinding',
        notes: '',
        technician: 'Sam',
      });
    });
  });
});
