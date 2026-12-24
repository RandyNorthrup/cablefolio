// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../shared/connections.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { ap, IDS, switchItem, tree } from '../test-utils/fixtures.ts';
import { PortGroups } from './PortGroups.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { Item } from '../../shared/schemas/item.ts';
import type { PortGroup } from '../../shared/schemas/port-group.ts';

const AT = '2026-09-08T00:00:00.000Z';

const lag: PortGroup = {
  id: 'gr1',
  clientId: IDS.client,
  itemId: switchItem.id,
  kind: 'lag',
  label: 'ag0',
  memberPorts: [1, 2],
  monitorPort: null,
  notes: '',
  createdAt: AT,
  updatedAt: AT,
};

function renderGroups(
  item: Item,
  portGroups: PortGroup[] = [],
  routes: Record<string, FakeHandler> = {},
) {
  const api = fakeApi(routes);
  const result = render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <PortGroups
          item={item}
          index={indexClient({ ...tree, portGroups })}
          clientId={IDS.client}
        />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { api, ...result };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PortGroups', () => {
  it('lists a device’s LAG with its ports', () => {
    renderGroups(switchItem, [lag]);
    expect(screen.getByText('Link aggregation: ag0 · ports 1, 2')).toBeInTheDocument();
  });

  it('shows an empty state when the device has no groups', () => {
    renderGroups(switchItem, []);
    expect(screen.getByText(/No link groups yet/u)).toBeInTheDocument();
  });

  it('renders nothing for a device with no numbered ports', () => {
    const { container } = renderGroups(ap, []);
    expect(container.textContent).toBe('');
  });

  it('adds a bond from the ports typed into the form', async () => {
    const { api } = renderGroups(switchItem, [], {
      [`POST /api/clients/${IDS.client}/port-groups`]: () => ({
        status: 201,
        body: { portGroup: { ...lag, id: 'new', memberPorts: [3, 4] } },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    fireEvent.change(screen.getByLabelText('Bonded ports'), { target: { value: '3, 4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    const post = api.calls.find((call) => call.method === 'POST');
    expect((post?.body as { memberPorts: number[] }).memberPorts).toEqual([3, 4]);
  });

  it('adds a mirror with its source ports and monitor port, ignoring stray numbers', async () => {
    const { api } = renderGroups(switchItem, [], {
      [`POST /api/clients/${IDS.client}/port-groups`]: () => ({
        status: 201,
        body: {
          portGroup: { ...lag, id: 'new', kind: 'mirror', memberPorts: [5, 6], monitorPort: 24 },
        },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'mirror' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'span1' } });
    // Blank, zero, repeated, and fractional entries are dropped; the rest keep their order.
    fireEvent.change(screen.getByLabelText('Source ports'), {
      target: { value: '5, , 0, 6, 5, 2.5' },
    });
    fireEvent.change(screen.getByLabelText('Monitor port'), { target: { value: '24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        kind: 'mirror',
        label: 'span1',
        memberPorts: [5, 6],
        monitorPort: 24,
      });
    });
  });

  it('shows a group’s notes and removes a group behind a confirm', async () => {
    const { api } = renderGroups(switchItem, [{ ...lag, notes: 'Uplink pair' }], {
      [`DELETE /api/port-groups/${lag.id}`]: { status: 204 },
    });
    expect(screen.getByText('Uplink pair')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Remove/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
