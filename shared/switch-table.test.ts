// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { indexClient } from './connections.ts';
import { SWITCH_TABLE_MAX_CHARS } from './constants.ts';
import { BLANK_LINK_DETAILS, type Connection } from './schemas/connection.ts';
import {
  parsePortNumber,
  parseSwitchTable,
  proposeSwitchTable,
  type SwitchPortSnapshot,
} from './switch-table.ts';
import {
  dropFixture,
  FIXTURE_AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { ClientTree } from './schemas/responses.ts';

function portRow(number: number, overrides: Partial<SwitchPortSnapshot> = {}): SwitchPortSnapshot {
  return {
    number: String(number),
    label: '',
    vlan: '',
    mode: 'access',
    speed: '',
    duplex: '',
    enabled: true,
    ...overrides,
  };
}

function buildEstate() {
  const clientId = '00000000-0000-4000-8000-000000000001';
  const propertyId = '00000000-0000-4000-8000-000000000010';
  const mdfId = '00000000-0000-4000-8000-000000000020';
  const lobbyId = '00000000-0000-4000-8000-000000000021';
  const detachedId = '00000000-0000-4000-8000-000000000022';
  const rackId = '00000000-0000-4000-8000-000000000030';

  const coreSwitch = itemFixture('00000000-0000-4000-8000-000000000100', 'switch', {
    rackId,
    name: 'SW-CORE',
    identifier: 'SW01',
    details: { portCount: 24 },
  });
  const distSwitch = itemFixture('00000000-0000-4000-8000-000000000101', 'switch', {
    rackId,
    name: 'SW-DIST',
    identifier: 'SW02',
    ipAddress: '2001:0db8:0000:0000:0000:0000:0000:0002',
    macAddress: 'aa:bb:cc:00:00:02',
    details: { portCount: 8 },
  });
  const nas = itemFixture('00000000-0000-4000-8000-000000000102', 'server_nas', {
    rackId,
    name: 'Backup NAS',
    macAddress: 'aa:bb:cc:00:00:10',
    extraMacs: [{ mac: 'aa:bb:cc:00:00:11', label: 'NIC 2' }],
  });
  const lobbyAp = itemFixture('00000000-0000-4000-8000-000000000103', 'access_point', {
    roomId: lobbyId,
    name: 'AP-LOBBY',
    macAddress: '11:22:33:44:55:66',
  });
  const garageCam = itemFixture('00000000-0000-4000-8000-000000000104', 'camera', {
    roomId: detachedId,
    name: 'CAM-GARAGE',
    macAddress: '77:88:99:aa:bb:cc',
  });
  const lobbyRun = dropFixture('00000000-0000-4000-8000-000000000200', lobbyId, 'C-01', {
    label: 'DR-LOBBY-1',
    fromNode: { type: 'rack', id: rackId, port: null },
  });

  const mdf = roomFixture(mdfId, {
    racks: [rackFixture(rackId, mdfId, 'MDF-A', [coreSwitch, distSwitch, nas])],
  });
  const lobby = roomFixture(lobbyId, { items: [lobbyAp], drops: [lobbyRun] });
  const detached = roomFixture(detachedId, { items: [garageCam] });
  const propertyTree = propertyFixture(propertyId, 'Clinic', [mdf, lobby, detached]);

  const tree: ClientTree = {
    client: {
      identifier: '',
      id: clientId,
      name: 'Acme',
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    },
    properties: [propertyTree],
  };

  return {
    coreSwitch,
    distSwitch,
    nas,
    lobbyAp,
    garageCam,
    lobbyRun,
    tree,
    index: indexClient(tree),
    propertyItems: [coreSwitch, distSwitch, nas, lobbyAp, garageCam],
  };
}

describe('parsePortNumber', () => {
  it('extracts physical 1-based ports across vendor interface syntaxes', () => {
    expect(parsePortNumber('Gi1/0/24')).toBe(24);
    expect(parsePortNumber('Gig 1/0/3')).toBe(3);
    expect(parsePortNumber('TenGigabitEthernet1/1/4')).toBe(4);
    expect(parsePortNumber('Eth1/5')).toBe(5);
    expect(parsePortNumber('ge-0/0/14.0')).toBe(14);
    expect(parsePortNumber('1/g12')).toBe(12);
    expect(parsePortNumber('0/7')).toBe(7);
    expect(parsePortNumber('ether9')).toBe(9);
    expect(parsePortNumber('sfp-sfpplus2')).toBe(2);
    expect(parsePortNumber('Port 6')).toBe(6);
    expect(parsePortNumber('18')).toBe(18);
  });

  it('rejects LAGs, VLANs, loopbacks, CPU, subinterfaces, and zero ports', () => {
    expect(parsePortNumber('Po1')).toBeNull();
    expect(parsePortNumber('Port-channel12')).toBeNull();
    expect(parsePortNumber('ae0')).toBeNull();
    expect(parsePortNumber('Vlan10')).toBeNull();
    expect(parsePortNumber('Lo0')).toBeNull();
    expect(parsePortNumber('CPU')).toBeNull();
    expect(parsePortNumber('mgmt0')).toBeNull();
    expect(parsePortNumber('Gi1/0/5.20')).toBeNull();
    expect(parsePortNumber('ge-0/0/0')).toBeNull();
    expect(parsePortNumber('')).toBeNull();
  });
});

describe('parseSwitchTable', () => {
  it('auto-detects Cisco LLDP neighbors including wrapped two-line hostnames', () => {
    const sample = [
      'SW-CORE# show lldp neighbors',
      'Capability codes:',
      'Device ID           Local Intf     Hold-time  Capability  Port ID',
      'SW-DIST.corp.local  Gi1/0/24       120        B,R         Gi1/0/1',
      'ap-lobby-very-long-fqdn.corp.example.com',
      '                    Gi1/0/5        120        B,W         eth0',
      'Total entries displayed: 2',
    ].join('\n');

    const parsed = parseSwitchTable(sample);
    expect(parsed.tooLarge).toBe(false);
    expect(parsed.format).toBe('lldp');
    expect(parsed.entries).toEqual([
      {
        kind: 'lldp',
        localInterface: 'Gi1/0/24',
        localPort: 24,
        neighborName: 'SW-DIST.corp.local',
        remoteInterface: 'Gi1/0/1',
        remotePort: 1,
      },
      {
        kind: 'lldp',
        localInterface: 'Gi1/0/5',
        localPort: 5,
        neighborName: 'ap-lobby-very-long-fqdn.corp.example.com',
        remoteInterface: 'eth0',
        remotePort: null,
      },
    ]);
  });

  it('parses LLDP detail blocks with chassis MAC and management IPv6', () => {
    const sample = [
      'Local Intf: Gi1/0/2',
      'Chassis id: aabb.cc00.0002',
      'Port id: Gi1/0/8',
      'System Name: dist-alias',
      'Management Addresses:',
      '    IPV6: 2001:db8::2',
      '------------------------------------------------',
    ].join('\n');

    const parsed = parseSwitchTable(sample);
    expect(parsed.format).toBe('lldp');
    expect(parsed.entries).toEqual([
      {
        kind: 'lldp',
        localInterface: 'Gi1/0/2',
        localPort: 2,
        neighborName: 'dist-alias',
        remoteInterface: 'Gi1/0/8',
        remotePort: 8,
        macAddress: 'aa:bb:cc:00:00:02',
        managementIp: '2001:db8::2',
      },
    ]);
  });

  it('auto-detects Juniper local-first LLDP tables', () => {
    const sample = [
      'Local Interface    Parent Interface    Chassis Id          Port info          System Name',
      'ge-0/0/4           -                   11:22:33:44:55:66   eth0               AP-LOBBY',
    ].join('\n');

    const parsed = parseSwitchTable(sample);
    expect(parsed.format).toBe('lldp');
    expect(parsed.entries).toEqual([
      {
        kind: 'lldp',
        localInterface: 'ge-0/0/4',
        localPort: 4,
        neighborName: 'AP-LOBBY',
        remoteInterface: 'eth0',
        remotePort: null,
        macAddress: '11:22:33:44:55:66',
      },
    ]);
  });

  it('auto-detects Cisco CDP tabular (multi-word interfaces) and detail output', () => {
    const table = [
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
      'SW-DIST          Gig 1/0/24        155              S I   WS-C2960  Gig 0/2',
    ].join('\n');
    const detail = [
      '-------------------------',
      'Device ID: SW-DIST.local',
      'Entry address(es):',
      '  IP address: 10.0.0.2',
      'Interface: GigabitEthernet1/0/23,  Port ID (outgoing port): GigabitEthernet0/3',
    ].join('\n');

    expect(parseSwitchTable(table)).toMatchObject({
      format: 'cdp',
      entries: [
        {
          kind: 'cdp',
          localInterface: 'Gig 1/0/24',
          localPort: 24,
          neighborName: 'SW-DIST',
          remoteInterface: 'Gig 0/2',
          remotePort: 2,
        },
      ],
    });
    expect(parseSwitchTable(detail)).toMatchObject({
      format: 'cdp',
      entries: [
        {
          kind: 'cdp',
          localInterface: 'GigabitEthernet1/0/23',
          localPort: 23,
          neighborName: 'SW-DIST.local',
          remoteInterface: 'GigabitEthernet0/3',
          remotePort: 3,
          managementIp: '10.0.0.2',
        },
      ],
    });
  });

  it('parses MAC address tables across formats and drops CPU/LAG rows', () => {
    const sample = [
      '          Mac Address Table',
      '-------------------------------------------',
      'Vlan    Mac Address       Type        Ports',
      '----    -----------       --------    -----',
      ' All    0100.0ccc.cccc    STATIC      CPU',
      '  10    aabb.cc00.0011    DYNAMIC     Gi1/0/3',
      '* 20    11:22:33:44:55:66 dynamic  0  F  F  Eth1/5',
      '  30    77-88-99-aa-bb-cc DYNAMIC     Po1',
    ].join('\n');

    const parsed = parseSwitchTable(sample);
    expect(parsed.format).toBe('mac');
    expect(parsed.entries).toEqual([
      {
        kind: 'mac',
        localInterface: 'Gi1/0/3',
        localPort: 3,
        macAddress: 'aa:bb:cc:00:00:11',
        vlan: '10',
      },
      {
        kind: 'mac',
        localInterface: 'Eth1/5',
        localPort: 5,
        macAddress: '11:22:33:44:55:66',
        vlan: '20',
      },
    ]);
    expect(parsed.skippedLines).toBe(1);
  });

  it('preserves multi-word descriptions and normalizes VLAN, speed, duplex, and state in interface status', () => {
    const sample = [
      'Port      Name               Status       Vlan       Duplex  Speed Type',
      'Gi1/0/1   Reception AP       connected    20         a-full  a-1000 10/100/1000BaseTX',
      'Gi1/0/2   Uplink MDF         connected    trunk      full    10G    SFP-10GBase-SR',
      'Gi1/0/3   Unused jack        disabled     10         auto    auto   10/100/1000BaseTX',
    ].join('\n');

    const parsed = parseSwitchTable(sample);
    expect(parsed.format).toBe('interface');
    expect(parsed.entries).toEqual([
      {
        kind: 'interface',
        localInterface: 'Gi1/0/1',
        localPort: 1,
        description: 'Reception AP',
        vlan: '20',
        mode: 'access',
        duplex: 'full',
        speed: '1G',
        enabled: true,
      },
      {
        kind: 'interface',
        localInterface: 'Gi1/0/2',
        localPort: 2,
        description: 'Uplink MDF',
        mode: 'trunk',
        duplex: 'full',
        speed: '10G',
        enabled: true,
      },
      {
        kind: 'interface',
        localInterface: 'Gi1/0/3',
        localPort: 3,
        description: 'Unused jack',
        vlan: '10',
        mode: 'access',
        duplex: 'auto',
        enabled: false,
      },
    ]);
  });

  it('refuses oversized pasted input honestly', () => {
    const parsed = parseSwitchTable('x'.repeat(SWITCH_TABLE_MAX_CHARS + 1));
    expect(parsed).toEqual({ format: null, entries: [], skippedLines: 0, tooLarge: true });
  });

  it('returns null format on unrecognized text', () => {
    const parsed = parseSwitchTable('hello world nothing tabular here');
    expect(parsed.format).toBeNull();
    expect(parsed.entries).toEqual([]);
  });
});

describe('proposeSwitchTable', () => {
  it('proposes validated in-rack and single-run links, protects hand-entered labels, and flags already-linked/out-of-reach/out-of-range rows', () => {
    const estate = buildEstate();
    const existingLink: Connection = {
      id: '00000000-0000-4000-8000-000000000300',
      clientId: estate.tree.client.id,
      a: { itemId: estate.coreSwitch.id, port: 1 },
      b: { itemId: estate.distSwitch.id, port: 1 },
      medium: 'cable',
      fiberMode: null,
      termination: 'rj45',
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    };

    const sample = [
      'Device ID           Local Intf     Hold-time  Capability  Port ID',
      'SW-DIST             Gi1/0/1        120        B,R         Gi1/0/1',
      'SW-DIST.corp.local  Gi1/0/24       120        B,R         Gi1/0/2',
      'AP-LOBBY            Gi1/0/5        120        B,W         eth0',
      'CAM-GARAGE          Gi1/0/6        120        T           eth0',
      'ISP-DEMARC          Gi1/0/7        120        R           eth1',
      'SW-DIST             Gi1/0/48       120        B,R         Gi1/0/3',
    ].join('\n');

    const proposals = proposeSwitchTable(parseSwitchTable(sample), {
      switchItem: estate.coreSwitch,
      capacity: 24,
      currentRows: [portRow(5, { label: 'Existing AP label' })],
      index: estate.index,
      connections: [existingLink],
      propertyItems: estate.propertyItems,
    });

    expect(
      proposals.links.map((link) => ({
        localPort: link.localPort,
        remote: link.remoteItemName,
        remotePort: link.remotePort,
        dropLabel: link.dropLabel,
        matchedBy: link.matchedBy,
      })),
    ).toEqual([
      {
        localPort: 5,
        remote: 'AP-LOBBY',
        remotePort: null,
        dropLabel: 'DR-LOBBY-1',
        matchedBy: 'name',
      },
      { localPort: 24, remote: 'SW-DIST', remotePort: 2, dropLabel: '', matchedBy: 'name' },
    ]);

    // Port 5 already had a label, so LLDP does not propose overwriting it; ports 1, 6, 7, 24 get blank-slot descriptions.
    expect(proposals.portUpdates.map((update) => [update.port, update.patch.label])).toEqual([
      [1, 'SW-DIST'],
      [6, 'CAM-GARAGE'],
      [7, 'ISP-DEMARC'],
      [24, 'SW-DIST'],
    ]);

    expect(proposals.notes.map((note) => note.kind)).toEqual([
      'already-linked',
      'skipped-link',
      'unmatched',
      'out-of-range',
    ]);
  });

  it('matches extra MACs in MAC tables and skips multi-MAC uplink ports', () => {
    const estate = buildEstate();
    const sample = [
      'Vlan    Mac Address       Type        Ports',
      '  10    aabb.cc00.0011    DYNAMIC     Gi1/0/3',
      '  10    aa:bb:cc:00:00:02 DYNAMIC     Gi1/0/4',
      '  10    11:22:33:44:55:66 DYNAMIC     Gi1/0/12',
      '  10    de:ad:be:ef:00:01 DYNAMIC     Gi1/0/12',
    ].join('\n');

    const proposals = proposeSwitchTable(parseSwitchTable(sample), {
      switchItem: estate.coreSwitch,
      capacity: 24,
      currentRows: [],
      index: estate.index,
      connections: [],
      propertyItems: estate.propertyItems,
    });

    // Port 3 matches Backup NAS via extraMacs and sets access VLAN 10.
    expect(proposals.links).toHaveLength(1);
    expect(proposals.links[0]).toMatchObject({
      localPort: 3,
      remoteItemName: 'Backup NAS',
      matchedBy: 'mac',
    });
    expect(proposals.portUpdates).toMatchObject([
      { port: 3, patch: { vlan: '10' } },
      { port: 4, patch: { vlan: '10' } },
    ]);

    // Port 4 matches SW-DIST (8 numbered ports), which needs a remote port number; port 12 has 2 MACs (uplink).
    expect(proposals.notes.map((note) => [note.port, note.kind])).toEqual([
      [4, 'skipped-link'],
      [12, 'multi-mac'],
    ]);
  });

  it('matches canonical IPv6 management addresses and reports ambiguous hostnames without guessing', () => {
    const estate = buildEstate();
    const twinA = itemFixture('00000000-0000-4000-8000-000000000190', 'access_point', {
      roomId: estate.lobbyAp.roomId,
      name: 'Printer-1',
    });
    const twinB = itemFixture('00000000-0000-4000-8000-000000000191', 'access_point', {
      roomId: estate.lobbyAp.roomId,
      name: 'printer 1',
    });
    const sample = [
      'Local Intf: Gi1/0/8',
      'Port id: Gi1/0/4',
      'System Name: unknown-alias',
      'Management Addresses:',
      '  IPV6: 2001:db8::2',
      '----',
      'Local Intf: Gi1/0/9',
      'Port id: eth0',
      'System Name: printer_1',
    ].join('\n');

    const proposals = proposeSwitchTable(parseSwitchTable(sample), {
      switchItem: estate.coreSwitch,
      capacity: 24,
      currentRows: [],
      index: estate.index,
      connections: [],
      propertyItems: [...estate.propertyItems, twinA, twinB],
    });

    expect(proposals.links).toMatchObject([
      { localPort: 8, remoteItemName: 'SW-DIST', remotePort: 4, matchedBy: 'ip' },
    ]);
    expect(proposals.notes).toMatchObject([{ port: 9, kind: 'ambiguous' }]);
  });

  it('leaves interface-status updates that replace an existing label unchecked by default', () => {
    const estate = buildEstate();
    const sample = [
      'Port      Name               Status       Vlan       Duplex  Speed Type',
      'Gi1/0/1   New reception      connected    20         a-full  a-1000 BaseTX',
      'Gi1/0/2   Fresh jack         connected    30         a-full  a-1000 BaseTX',
    ].join('\n');

    const proposals = proposeSwitchTable(parseSwitchTable(sample), {
      switchItem: estate.coreSwitch,
      capacity: 24,
      currentRows: [portRow(1, { label: 'Hand typed' }), portRow(2)],
      index: estate.index,
      connections: [],
      propertyItems: estate.propertyItems,
    });

    expect(proposals.portUpdates[0]?.overwritesLabel).toBe(true);
    expect(proposals.portUpdates[0]?.defaultSelected).toBe(false);
    expect(proposals.portUpdates[1]?.overwritesLabel).toBe(false);
    expect(proposals.portUpdates[1]?.defaultSelected).toBe(true);
  });

  it('handles ProCurve LLDP, interface descriptions, headerless snippets, blank input, and forced formats', () => {
    expect(parseSwitchTable(' ')).toEqual({
      format: null,
      entries: [],
      skippedLines: 0,
      tooLarge: false,
    });

    // ProCurve local-first LLDP table (with a short garbage line skipped).
    const procurve = [
      'Port   ChassisId          PortId  PortDescr  SysName',
      '5      11:22:33:44:55:66  eth0    LAN        AP-LOBBY',
      'badrow',
    ].join('\n');
    const parsedProcurve = parseSwitchTable(procurve);
    expect(parsedProcurve.format).toBe('lldp');
    expect(parsedProcurve.entries[0]).toMatchObject({
      localPort: 5,
      macAddress: '11:22:33:44:55:66',
      neighborName: 'AP-LOBBY',
    });
    expect(parsedProcurve.skippedLines).toBe(1);

    // `show interfaces description` with multi-word descriptions and admin down.
    const desc = [
      'Interface   Status      Protocol  Description',
      'Gi1/0/1     up          up        Front desk uplink',
      'Gi1/0/2     admin down  down      Spare wall jack',
      'Gi1/0/3     down        down      --',
    ].join('\n');
    expect(parseSwitchTable(desc)).toMatchObject({
      format: 'interface',
      entries: [
        { localPort: 1, description: 'Front desk uplink', enabled: true },
        { localPort: 2, description: 'Spare wall jack', enabled: false },
        { localPort: 3 },
      ],
    });

    // Headerless fallback: status anchor and two-space `Port  Description`.
    const headerlessStatus = 'Gi1/0/4  Printer corner  connected  15  a-full  2500  BaseTX';
    expect(parseSwitchTable(headerlessStatus)).toMatchObject({
      format: 'interface',
      entries: [{ localPort: 4, description: 'Printer corner', vlan: '15', speed: '2.5G' }],
    });
    const headerlessDesc = 'Gi1/0/6   West conference room\njunk';
    expect(parseSwitchTable(headerlessDesc, 'interface')).toMatchObject({
      format: 'interface',
      entries: [{ localPort: 6, description: 'West conference room' }],
      skippedLines: 1,
    });

    // Headerless MAC detection and forced neighbor table with trailing orphan hostname + MAC device id.
    expect(parseSwitchTable('10  aa:bb:cc:00:00:11  DYNAMIC  Gi1/0/3').format).toBe('mac');
    const orphan = parseSwitchTable(
      ['aa:bb:cc:00:00:11  Gi1/0/2  120  B  eth0', 'orphan-host'].join('\n'),
      'lldp',
    );
    expect(orphan.entries[0]).toMatchObject({ localPort: 2, macAddress: 'aa:bb:cc:00:00:11' });
    expect(orphan.skippedLines).toBe(1);

    // LLDP detail with "not advertised" system name.
    const notAdv = parseSwitchTable(
      ['Local Intf: Gi1/0/1', 'System Name: not advertised', 'Port id: eth0'].join('\n'),
    );
    expect(notAdv.entries[0]?.neighborName).toBeUndefined();
  });

  it('guards duplicate port claims, single-port devices, multiple/zero free cable runs, and unchanged ports', () => {
    const estate = buildEstate();
    const onePort = itemFixture('00000000-0000-4000-8000-000000000180', 'media_converter', {
      rackId: estate.coreSwitch.rackId,
      name: 'Media-1',
      details: { portCount: 1 },
    });
    const lobbyExtraRun = dropFixture(
      '00000000-0000-4000-8000-000000000201',
      estate.lobbyAp.roomId ?? '',
      'C-02',
      {
        label: 'DR-LOBBY-2',
        fromNode: { type: 'rack', id: estate.coreSwitch.rackId ?? '', port: null },
      },
    );
    const prop = estate.tree.properties[0];
    const [mdf, lobby, detached] = prop?.rooms ?? [];
    const multiRunTree: ClientTree = {
      ...estate.tree,
      properties:
        prop && mdf && lobby && detached
          ? [
              {
                ...prop,
                rooms: [
                  {
                    ...mdf,
                    racks: mdf.racks.map((r) => ({ ...r, items: [...r.items, onePort] })),
                  },
                  { ...lobby, drops: [...lobby.drops, lobbyExtraRun] },
                  detached,
                ],
              },
            ]
          : [],
    };

    const sample = [
      'Device ID  Local Intf  Hold-time  Capability  Port ID',
      'SW-DIST    Gi1/0/2     120        B,R         Gi1/0/3',
      'SW-DIST    Gi1/0/2     120        B,R         Gi1/0/4',
      'SW-DIST    Gi1/0/3     120        B,R         Gi1/0/3',
      'Media-1    Gi1/0/4     120        B           eth0',
      'AP-LOBBY   Gi1/0/5     120        W           eth0',
    ].join('\n');

    const multiProposals = proposeSwitchTable(parseSwitchTable(sample), {
      switchItem: estate.coreSwitch,
      capacity: 24,
      currentRows: [
        portRow(2, { label: 'SW-DIST' }),
        portRow(3, { label: 'SW-DIST' }),
        portRow(4, { label: 'Media-1' }),
        portRow(5, { label: 'AP-LOBBY' }),
      ],
      index: indexClient(multiRunTree),
      connections: [],
      propertyItems: [...estate.propertyItems, onePort],
    });

    expect(multiProposals.links.map((l) => [l.localPort, l.remoteItemName, l.remotePort])).toEqual([
      [2, 'SW-DIST', 3],
      [4, 'Media-1', 1],
    ]);
    // Duplicate local port 2, duplicate remote port SW-DIST:3, and 2 free cable runs to AP-LOBBY all produce skipped-link notes.
    expect(multiProposals.notes.map((n) => n.kind)).toEqual([
      'skipped-link',
      'skipped-link',
      'skipped-link',
    ]);
    expect(multiProposals.portUpdates).toEqual([]);

    // Non-blank `before` values and zero-free-run note when the only drop is already used.
    const busyDropLink: Connection = {
      id: '00000000-0000-4000-8000-000000000399',
      clientId: estate.tree.client.id,
      a: { itemId: estate.distSwitch.id, port: 1 },
      b: { itemId: estate.lobbyAp.id, port: null },
      medium: 'cable',
      fiberMode: null,
      termination: 'rj45',
      dropId: estate.lobbyRun.id,
      ...BLANK_LINK_DETAILS,
      notes: '',
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    };
    const busyProposal = proposeSwitchTable(
      parseSwitchTable(
        [
          'Device ID  Local Intf  Hold-time  Capability  Port ID',
          'AP-LOBBY   Gi1/0/5     120        W           eth0',
        ].join('\n'),
      ),
      {
        switchItem: estate.coreSwitch,
        capacity: 24,
        currentRows: [],
        index: estate.index,
        connections: [busyDropLink],
        propertyItems: estate.propertyItems,
      },
    );
    expect(busyProposal.notes[0]?.summary).toContain('no free cable run');

    const diffExisting = proposeSwitchTable(
      parseSwitchTable(
        [
          'Port     Name     Status    Vlan   Duplex  Speed Type',
          'Gi1/0/1  Uplink   disabled  trunk  half    10G   SFP',
        ].join('\n'),
      ),
      {
        switchItem: estate.coreSwitch,
        capacity: 24,
        currentRows: [
          portRow(1, {
            label: 'Uplink',
            mode: 'access',
            vlan: '10',
            duplex: 'full',
            speed: '1G',
            enabled: true,
          }),
        ],
        index: estate.index,
        connections: [],
        propertyItems: estate.propertyItems,
      },
    );
    expect(diffExisting.portUpdates[0]?.fields.map((f) => [f.field, f.before, f.after])).toEqual([
      ['mode', 'access', 'trunk'],
      ['speed', '1G', '10G'],
      ['duplex', 'full', 'half'],
      ['enabled', 'enabled', 'disabled'],
    ]);
  });
});
