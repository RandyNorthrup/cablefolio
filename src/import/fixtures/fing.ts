// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A Fing desktop CSV export of a small clinic network, as the app writes it:
// a byte-order mark, CRLF row ends, quoted cells with commas inside, and one
// row whose MAC is unreadable. Every address and name is invented.

/** U+FEFF, the byte-order mark. */
const BOM_CODE_POINT = 0xfe_ff;
const BOM = String.fromCodePoint(BOM_CODE_POINT);

export const FING_CSV = [
  `${BOM}IP Address,MAC Address,Vendor,Device Type,Name,Model,Hostname`,
  '10.0.0.1,AA:BB:CC:00:00:01,Ubiquiti Networks,Router,Gateway,UDM-Pro,udm',
  '10.0.0.2,AA:BB:CC:00:00:02,Ubiquiti Networks,Switch,"Core, 24 ports",USW-24-PoE,switch-core',
  '10.0.0.10,AA:BB:CC:00:00:10,Ubiquiti Networks,Wi-Fi,,U6-LR,ap-lobby',
  '10.0.0.30,AA:BB:CC:00:00:30,Axis Communications,IP Camera,"Door ""front""",M3065-V,',
  '10.0.0.40,AA:BB:CC:00:00:40,Brother Industries,Printer,Reception printer,HL-L2350DW,BRW1234',
  '10.0.0.50,AA:BB:CC:00:00:50,Synology,NAS,Backups,DS923+,nas',
  '10.0.0.60,AA:BB:CC:00:00:60,Apple,Computer,Front desk iMac,iMac,front-desk',
  '10.0.0.999,not a mac,Unknown,Generic,Mystery box,,',
].join('\r\n');

/**
 * The same scan as the Fing app's JSON export. Assumed field names (there is
 * no published schema): a top-level `devices` array whose objects carry
 * `ip`, `mac`, `vendor`, `type`, `name`, `model`, and `hostname`.
 */
export const FING_JSON = JSON.stringify({
  network: { name: 'Clinic', gateway: '10.0.0.1' },
  devices: [
    {
      ip: '10.0.0.1',
      mac: 'AA:BB:CC:00:00:01',
      vendor: 'Ubiquiti Networks',
      type: 'Router',
      name: 'Gateway',
      model: 'UDM-Pro',
      hostname: 'udm',
      first_seen: '2026-08-01T10:00:00Z',
    },
    {
      ip: '10.0.0.10',
      mac: 'AA:BB:CC:00:00:10',
      vendor: 'Ubiquiti Networks',
      type: 'Wi-Fi',
      name: '',
      model: 'U6-LR',
      hostname: 'ap-lobby',
      first_seen: '2026-08-01T10:00:00Z',
    },
  ],
});
