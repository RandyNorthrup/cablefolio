// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// UniFi device lists. The Network application's own API
// (`/api/s/<site>/stat/device`) answers `{ data: [device…] }` with, among
// a hundred other keys, `mac`, `model`, `name`, `ip`, `version`, `type`
// (`uap`, `usw`, `ugw`, `udm`, `uxg`), and `serial`; the Site Manager API
// (`/v1/devices`) answers `{ data: [{ hostId, hostName, devices: [device…] }] }`
// whose devices carry `mac`, `model`, `name`, `ip`, `firmwareVersion`, and
// `productLine`. Both are invented here, with nested keys the import ignores.

export const UNIFI_NETWORK_JSON = JSON.stringify({
  meta: { rc: 'ok' },
  data: [
    {
      mac: 'aa:bb:cc:11:00:01',
      model: 'UDMPRO',
      name: 'Gateway',
      ip: '10.0.0.1',
      version: '4.1.13',
      type: 'udm',
      serial: 'UDM0001',
      uplink: { type: 'wire' },
      port_table: [{ port_idx: 1 }],
    },
    {
      mac: 'aa:bb:cc:11:00:02',
      model: 'USL24P',
      name: 'Closet switch',
      ip: '10.0.0.2',
      version: '7.1.28',
      type: 'usw',
      serial: 'USW0002',
    },
    {
      mac: 'aa:bb:cc:11:00:03',
      model: 'U6LR',
      name: '',
      ip: '10.0.0.10',
      version: '6.6.77',
      type: 'uap',
      serial: 'UAP0003',
    },
    {
      mac: 'aa:bb:cc:11:00:04',
      model: 'UXGLite',
      name: 'Backup gateway',
      ip: '10.0.0.4',
      version: '4.1.13',
      type: 'uxg',
      serial: 'UXG0004',
    },
  ],
});

export const UNIFI_SITE_MANAGER_JSON = JSON.stringify({
  data: [
    {
      hostId: 'host-1',
      hostName: 'Clinic console',
      devices: [
        {
          id: 'dev-1',
          mac: 'AABBCC110005',
          model: 'UAP-AC-Pro',
          name: 'Hall AP',
          ip: '10.0.0.11',
          firmwareVersion: '6.6.77',
          productLine: 'network',
          shortname: 'UAPACPRO',
        },
        {
          id: 'dev-2',
          mac: 'AABBCC110006',
          model: 'G4 Doorbell',
          name: 'Front door',
          ip: '10.0.0.31',
          firmwareVersion: '4.72.30',
          productLine: 'protect',
          shortname: 'UVCG4DOORBELL',
        },
      ],
    },
  ],
});

/** A list saved as a bare array, the way a script would write it. */
export const UNIFI_ARRAY_JSON = JSON.stringify([
  { mac: 'aa:bb:cc:11:00:07', model: 'USW-Flex', name: 'Desk switch', ip: '10.0.0.7', type: 'usw' },
]);
