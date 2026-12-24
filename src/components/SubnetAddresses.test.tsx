// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, IDS, vlans } from '../test-utils/fixtures.ts';
import type { IpReservation, SubnetUsage } from '../../shared/schemas/ip.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The "Addresses" section of a VLAN page: the free-space figures per family,
// what holds each address, what is inside the DHCP range, what clashes, what
// falls outside every subnet, and reserving one.

const AT = '2026-09-15T00:00:00.000Z';

const vlan: Vlan = {
  ...(vlans[0] ?? {
    id: IDS.vlanStaff,
    clientId: IDS.client,
    propertyId: IDS.property,
    tag: 10,
    name: 'Staff',
    subnet: '',
    gateway: '',
    purpose: '',
    notes: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: '',
    dhcpEnd: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  }),
  dhcpStart: '10.0.10.100',
  dhcpEnd: '10.0.10.200',
};

const usage: SubnetUsage = {
  spaces: [
    {
      family: 'ipv4',
      subnet: '10.0.10.0/24',
      usable: '254',
      used: 2,
      dhcpRange: '101',
      addresses: [
        {
          address: '10.0.10.1',
          kind: 'gateway',
          name: 'Gateway',
          itemId: null,
          inDhcpRange: false,
          clashesWith: '',
        },
        {
          address: '10.0.10.150',
          kind: 'device',
          name: 'Core switch',
          itemId: IDS.switchItem,
          inDhcpRange: true,
          clashesWith: 'Held for the NVR',
        },
      ],
    },
  ],
  outOfSubnet: [
    {
      address: '192.168.1.9',
      kind: 'device',
      name: 'Old printer',
      itemId: IDS.panel,
      inDhcpRange: false,
      clashesWith: '',
    },
  ],
};

const reservation: IpReservation = {
  id: '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e',
  vlanId: vlan.id,
  address: '10.0.10.150',
  purpose: 'Held for the NVR',
  itemId: null,
  mac: 'aa:bb:cc:dd:ee:ff',
  notes: '',
  createdAt: AT,
  updatedAt: AT,
};

function routes(body: {
  usage: SubnetUsage;
  reservations: IpReservation[];
}): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    [`GET /api/vlans/${vlan.id}`]: { status: HTTP_STATUS.OK, body: { vlan } },
    [`GET /api/vlans/${vlan.id}/addresses`]: { status: HTTP_STATUS.OK, body },
  };
}

describe('the addresses of a subnet on the VLAN page', () => {
  it('counts each block, names every holder, and flags the range and the clash', async () => {
    fakeApi(routes({ usage, reservations: [reservation] }));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    const block = await screen.findByLabelText('Subnet 10.0.10.0/24');
    expect(block).toHaveTextContent('254 addresses · 2 in use · 252 free · 101 in the DHCP range');
    const table = within(block).getByRole('table', { name: 'Addresses in 10.0.10.0/24' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]?.textContent).toBe('10.0.10.1GatewayGateway');
    expect(rows[2]?.textContent).toContain('also held by Held for the NVR');
    expect(rows[2]?.textContent).toContain('inside the DHCP range');
    // What does not fit is named rather than hidden.
    const outside = screen.getByLabelText('Outside every subnet');
    expect(outside).toHaveTextContent('192.168.1.9');
    expect(
      within(screen.getByLabelText('Reservations')).getByText(/Held for the NVR/u),
    ).toBeInTheDocument();
  });

  it('says so when the VLAN records no subnet, and reserves an address', async () => {
    const api = fakeApi({
      ...routes({ usage: { spaces: [], outOfSubnet: [] }, reservations: [] }),
      [`POST /api/vlans/${vlan.id}/reservations`]: {
        status: HTTP_STATUS.CREATED,
        body: { reservation },
      },
    });
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    expect(await screen.findByText(/No subnet on this VLAN yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reserve an address' }));
    const form = screen.getByRole('form', { name: 'Reserve address' });
    // A subnet is not an address, and the form says so before anything is sent.
    fireEvent.change(within(form).getByLabelText('Address'), {
      target: { value: '10.0.10.0/24' },
    });
    fireEvent.submit(form);
    expect(await within(form).findByText(/one IP address/u)).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(within(form).getByLabelText('Address'), { target: { value: '10.0.10.50' } });
    fireEvent.change(within(form).getByLabelText('Purpose'), { target: { value: 'For the NVR' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        address: '10.0.10.50',
        purpose: 'For the NVR',
        itemId: null,
        mac: '',
        notes: '',
      });
    });
  });
});
