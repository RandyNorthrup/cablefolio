// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { indexClient } from '../../shared/connections.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { ap, switchItem, tree } from '../test-utils/fixtures.ts';
import { PortParent } from './PortParent.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { Item } from '../../shared/schemas/item.ts';

function renderParent(
  item: Item,
  routes: Record<string, FakeHandler> = {},
  index = indexClient(tree),
) {
  const api = fakeApi(routes);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <Router hook={memoryLocation({ path: '/' }).hook}>
          <PortParent item={item} index={index} />
        </Router>
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PortParent', () => {
  it('shows nothing hanging off, and offers to add one', () => {
    renderParent(ap);
    expect(screen.getByText(/Not hanging off a port/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hang off a port' })).toBeInTheDocument();
  });

  it('names the device and port a child hangs off, and detaches it', async () => {
    const child: Item = { ...ap, portParentItemId: switchItem.id, portParentPort: 5 };
    const api = renderParent(child, {
      [`PATCH /api/items/${child.id}`]: {
        status: 200,
        body: { item: child, brokenLinks: 0, brokenFeeds: 0 },
      },
    });
    expect(screen.getByRole('link', { name: 'Core switch' })).toBeInTheDocument();
    expect(screen.getByText(/port 5/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Detach from the port' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
  });

  it('hangs a device off a port, asking for the device and then the port first', async () => {
    const api = renderParent(ap, {
      [`PATCH /api/items/${ap.id}`]: {
        status: 200,
        body: {
          item: { ...ap, portParentItemId: switchItem.id, portParentPort: 3 },
          brokenLinks: 0,
          brokenFeeds: 0,
        },
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hang off a port' }));
    const form = screen.getByRole('form', { name: 'Hang off a port' });
    fireEvent.submit(form);
    expect(await screen.findByText('Choose the device this hangs off')).toBeInTheDocument();
    // Only devices with numbered ports are offered, and never the device itself.
    const device = within(form).getByLabelText<HTMLSelectElement>('Hangs off device');
    const offered = [...device.options].map((option) => option.label);
    expect(offered[0]).toBe('Choose a device');
    expect(offered).toContain('Core switch');
    expect(offered).not.toContain('AP Lobby');
    fireEvent.change(device, { target: { value: switchItem.id } });
    fireEvent.submit(form);
    expect(await screen.findByText('Choose a port on Core switch')).toBeInTheDocument();
    const port = within(form).getByLabelText<HTMLSelectElement>('Port on Core switch');
    expect(port.options).toHaveLength(25);
    fireEvent.change(port, { target: { value: '3' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        portParentItemId: switchItem.id,
        portParentPort: 3,
      });
    });
  });

  it('says when no device has ports to hang off', () => {
    renderParent(ap, {}, indexClient({ ...tree, properties: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Hang off a port' }));
    const device = screen.getByLabelText<HTMLSelectElement>('Hangs off device');
    expect([...device.options].map((option) => option.label)).toEqual(['No devices with ports']);
  });
});
