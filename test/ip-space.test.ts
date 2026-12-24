// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { createSite, DEVICE, nodeHistory, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { IpReservation, SubnetUsage } from '../shared/schemas/ip.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';

// A subnet's addresses against the real Worker: what is in use derived from the
// devices and the WAN links, the reservations beside them, the free-space
// figures in both families, an address in the DHCP range marked, a clash named,
// and a device outside every subnet raised on the dashboard.

let api: ApiClient;
let site: Site;
let vlan: Vlan;

const BLANK = {
  subnet: '',
  gateway: '',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
};

/** A device of the fixture room at one address, the way the form adds it. */
async function addAddressed(name: string, address: string): Promise<void> {
  await api(
    `/api/rooms/${site.room}/items`,
    { method: 'POST', json: { ...DEVICE, type: 'camera', name, ipAddress: address, details: {} } },
    HTTP_STATUS.CREATED,
  );
}

async function usageOf(vlanId: string): Promise<{
  usage: SubnetUsage;
  reservations: IpReservation[];
}> {
  return await api<{ usage: SubnetUsage; reservations: IpReservation[] }>(
    `/api/vlans/${vlanId}/addresses`,
  );
}

async function reserve(
  vlanId: string,
  input: Partial<IpReservation> & { readonly address: string },
): Promise<IpReservation> {
  const { reservation } = await api<{ reservation: IpReservation }>(
    `/api/vlans/${vlanId}/reservations`,
    {
      method: 'POST',
      json: { purpose: '', itemId: null, mac: '', notes: '', ...input },
    },
    HTTP_STATUS.CREATED,
  );
  return reservation;
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, { client: 'Address Co', property: 'Harbor Clinic' });
  const created = await api<{ vlan: Vlan }>(
    `/api/properties/${site.property}/vlans`,
    {
      method: 'POST',
      json: {
        ...BLANK,
        tag: 20,
        name: 'Cameras',
        subnet: '10.0.20.0/24',
        gateway: '10.0.20.1',
        subnet6: '2001:db8:20::/64',
        dhcpStart: '10.0.20.100',
        dhcpEnd: '10.0.20.200',
      },
    },
    HTTP_STATUS.CREATED,
  );
  vlan = created.vlan;
});

describe('the addresses of one subnet', () => {
  it('derives what is in use from the devices, and counts what is left', async () => {
    await addAddressed('Door camera', '10.0.20.50');
    await addAddressed('Gate camera', '10.0.20.150');
    const { usage } = await usageOf(vlan.id);
    const [ipv4, ipv6] = usage.spaces;
    expect(ipv4).toMatchObject({ subnet: '10.0.20.0/24', usable: '254', used: 3 });
    expect(ipv6).toMatchObject({ subnet: '2001:db8:20::/64', used: 0 });
    expect(
      ipv4?.addresses.map((address) => [address.address, address.name, address.inDhcpRange]),
    ).toEqual([
      ['10.0.20.1', 'Gateway', false],
      ['10.0.20.50', 'Door camera', false],
      ['10.0.20.150', 'Gate camera', true],
    ]);
    // Nothing is enumerated: the IPv6 block is counted, not listed.
    expect(ipv6?.usable).toBe((1n << 64n).toString());
    expect(ipv6?.addresses).toEqual([]);
  });

  it('reserves an address once, refusing a second row and a shape it cannot store', async () => {
    const held = await reserve(vlan.id, {
      address: '10.0.20.60',
      purpose: 'Held for the new NVR',
      mac: 'aa:bb:cc:dd:ee:ff',
    });
    expect(held).toMatchObject({ vlanId: vlan.id, address: '10.0.20.60', itemId: null });
    const clash = await api<{ error: string }>(
      `/api/vlans/${vlan.id}/reservations`,
      {
        method: 'POST',
        json: { address: '10.0.20.60', purpose: '', itemId: null, mac: '', notes: '' },
      },
      HTTP_STATUS.CONFLICT,
    );
    expect(clash.error).toBe(API_ERROR.CONFLICT);
    await api(
      `/api/vlans/${vlan.id}/reservations`,
      {
        method: 'POST',
        json: { address: '10.0.20.0/24', purpose: '', itemId: null, mac: '', notes: '' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { usage, reservations } = await usageOf(vlan.id);
    expect(reservations).toHaveLength(1);
    expect(usage.spaces[0]?.used).toBe(4);
    expect(usage.spaces[0]?.addresses.map((address) => address.kind)).toContain('reservation');
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'reservation_added: 10.0.20.60 on 20 · Cameras',
    );
  });

  it('names a second holder of one address and everything outside the subnets', async () => {
    await reserve(vlan.id, { address: '10.0.20.50', purpose: 'Pinned by the vendor' });
    await addAddressed('Old printer', '192.168.1.9');
    const { usage } = await usageOf(vlan.id);
    const clash = usage.spaces[0]?.addresses.find(
      (address) => address.address === '10.0.20.50' && address.kind === 'device',
    );
    expect(clash?.clashesWith).toBe('Pinned by the vendor');
    expect(usage.outOfSubnet.map((address) => [address.address, address.name])).toEqual([
      ['192.168.1.9', 'Old printer'],
    ]);
  });

  it('raises the device outside every subnet on the dashboard, with the page behind it', async () => {
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.devicesOutOfSubnet).toBeGreaterThanOrEqual(1);
    const attention = await api<Attention>('/api/attention');
    expect(attention.devicesOutOfSubnet.rows.map((row) => [row.name, row.detail])).toContainEqual([
      'Old printer',
      'Camera · 192.168.1.9 is in no subnet recorded here',
    ]);
  });

  it('edits and releases a reservation, and takes them with the VLAN', async () => {
    const { reservations } = await usageOf(vlan.id);
    const first = reservations.find((entry) => entry.address === '10.0.20.60');
    await api(`/api/ip-reservations/${first?.id ?? ''}`, {
      method: 'PATCH',
      json: { purpose: 'Held for the NVR' },
    });
    expect(await nodeHistory(api, 'properties', site.property)).toContain(
      'reservation_edited: 10.0.20.60: Purpose',
    );
    await api(
      `/api/ip-reservations/${first?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.NO_CONTENT,
    );
    await api(
      `/api/ip-reservations/${first?.id ?? ''}`,
      { method: 'DELETE' },
      HTTP_STATUS.NOT_FOUND,
    );
    await api(`/api/vlans/${vlan.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await call(`/api/vlans/${vlan.id}/addresses`, { cookie: await login() });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('a VLAN beside the others of its property', () => {
  it('leaves the cameras on their own VLAN rather than calling them outside every subnet', async () => {
    const harbor = await createSite(api, { client: 'Two VLANs Co', property: 'Harbor Clinic' });
    const makeVlan = async (tag: number, name: string, subnet: string): Promise<Vlan> => {
      const { vlan: made } = await api<{ vlan: Vlan }>(
        `/api/properties/${harbor.property}/vlans`,
        { method: 'POST', json: { ...BLANK, tag, name, subnet } },
        HTTP_STATUS.CREATED,
      );
      return made;
    };
    const office = await makeVlan(10, 'Office', '10.0.10.0/24');
    const cameraVlan = await makeVlan(30, 'Cameras', '10.0.30.0/24');
    const place = async (name: string, address: string): Promise<void> => {
      await api(
        `/api/rooms/${harbor.room}/items`,
        {
          method: 'POST',
          json: { ...DEVICE, type: 'camera', name, ipAddress: address, details: {} },
        },
        HTTP_STATUS.CREATED,
      );
    };
    await place('Lobby camera', '10.0.30.21');
    await place('Front desk PC', '10.0.10.40');
    await place('Old printer', '192.168.1.9');
    // A firewall whose uplink holds the provider's address, which no VLAN here records.
    await api(
      `/api/rooms/${harbor.room}/items`,
      {
        method: 'POST',
        json: {
          ...DEVICE,
          type: 'router',
          name: 'FW-EDGE',
          ipAddress: '10.0.10.1',
          details: {
            wans: [
              {
                label: 'WAN 1',
                isp: 'Example ISP',
                mode: 'Static',
                ipAddress: '203.0.113.10',
                gateway: '203.0.113.9',
                vlan: '',
                interfaceName: 'WAN1',
              },
            ],
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const outside = async (vlanId: string): Promise<string[]> => {
      const { usage } = await usageOf(vlanId);
      return usage.outOfSubnet.map((address) => address.name);
    };
    // The office VLAN names only what is in no recorded subnet at all.
    expect(await outside(office.id)).toEqual(['Old printer']);
    // The camera counts on its own VLAN's page, and the office PC is not called outside there.
    const cameras = await usageOf(cameraVlan.id);
    expect(cameras.usage.spaces[0]?.addresses.map((address) => address.name)).toEqual([
      'Lobby camera',
    ]);
    expect(await outside(cameraVlan.id)).toEqual(['Old printer']);
  });
});
