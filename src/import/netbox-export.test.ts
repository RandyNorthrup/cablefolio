// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { migrationRowSchema } from '../../shared/schemas/import-batch.ts';
import { zipFixture } from '../../shared/zip-fixture.ts';
import { bytesSource } from '../../shared/zip.ts';
import { netboxPlan } from './netbox-export.ts';
import type { ExportFile } from './migration.ts';

const encoder = new TextEncoder();

function textFile(name: string, content: string): ExportFile {
  return { name, source: bytesSource(encoder.encode(content)) };
}

describe('netboxPlan', () => {
  it('plans a combined NetBox REST API JSON bundle into schema-valid V1 migration rows', async () => {
    const bundle = {
      tenants: [
        { id: 1, name: 'Northwind Health', slug: 'northwind', description: 'Clinic group' },
      ],
      sites: [
        {
          id: 10,
          name: 'Portland HQ',
          slug: 'pdx-hq',
          tenant: { id: 1, name: 'Northwind Health' },
          region: { id: 2, name: 'OR' },
          physical_address: '100 Main St\nSuite 400',
          facility: 'DC-West',
          status: { value: 'active', label: 'Active' },
        },
      ],
      locations: [
        {
          id: 20,
          name: 'MDF Closet',
          site: { id: 10, name: 'Portland HQ' },
          parent: { id: 19, name: 'Floor 2' },
        },
      ],
      racks: [
        {
          id: 30,
          name: 'RK-01',
          site: { id: 10, name: 'Portland HQ' },
          location: { id: 20, name: 'MDF Closet' },
          u_height: 42,
          role: { id: 5, name: 'MDF' },
        },
      ],
      devices: [
        {
          id: 100,
          name: 'SW-CORE-01',
          site: { id: 10, name: 'Portland HQ' },
          rack: { id: 30, name: 'RK-01' },
          position: 40,
          role: { id: 7, name: 'Access Switch' },
          device_type: {
            model: 'USW-Pro-24-PoE',
            u_height: 1,
            manufacturer: { name: 'Ubiquiti' },
          },
          serial: 'SN-SW-01',
          primary_ip4: { address: '10.10.0.2/24' },
          asset_tag: 'AST-401',
          platform: { name: 'UniFi OS' },
        },
        {
          id: 101,
          name: 'FW-EDGE-01',
          site: { id: 10, name: 'Portland HQ' },
          rack: { id: 30, name: 'RK-01' },
          position: 42,
          device_role: { name: 'Firewall' },
          device_type: {
            model: 'FortiGate 60F',
            u_height: 1,
            manufacturer: { name: 'Fortinet' },
          },
          serial: 'FGT60F-99',
          primary_ip4: { address: '10.10.0.1/24' },
        },
      ],
      interfaces: [
        {
          device: { id: 100, name: 'SW-CORE-01' },
          name: 'vlan10',
          type: { value: 'virtual', label: 'Virtual' },
          mac_address: 'AA:BB:CC:DD:EE:00',
        },
        {
          device: { id: 100, name: 'SW-CORE-01' },
          name: 'gi0/1',
          type: { value: '1000base-t', label: '1000BASE-T' },
          mac_address: '00:11:22:33:44:55',
          mode: { label: 'Access' },
          untagged_vlan: { vid: 10, name: 'Staff' },
          description: 'Uplink to FW',
        },
        {
          device: { id: 100, name: 'SW-CORE-01' },
          name: 'sfp+1',
          type: { value: '10gbase-x-sfpp', label: 'SFP+' },
          mac_address: '00:11:22:33:44:56',
          enabled: false,
        },
      ],
      vlans: [
        {
          id: 50,
          vid: 10,
          name: 'Staff',
          site: { id: 10, name: 'Portland HQ' },
          description: 'LAN',
        },
        { id: 51, vid: 9999, name: 'BadTag', site: { id: 10, name: 'Portland HQ' } },
      ],
      prefixes: [
        { prefix: '10.10.10.0/24', vlan: { id: 50, vid: 10 } },
        { prefix: 'fd00:10::/64', vlan: { id: 50, vid: 10 } },
        { prefix: '10.99.0.0/16', site: { id: 10, name: 'Portland HQ' }, description: 'Mgmt pool' },
        { prefix: 'not-a-cidr', site: { id: 10, name: 'Portland HQ' } },
      ],
      cables: [
        {
          label: 'CBL-001',
          type: 'cat6a',
          color: '0000ff',
          length: 2,
          length_unit: { value: 'm' },
          a_terminations: [{ object: { device: { id: 100, name: 'SW-CORE-01' }, name: 'gi0/1' } }],
          b_terminations: [{ object: { device: { id: 101, name: 'FW-EDGE-01' }, name: 'port1' } }],
        },
        {
          label: 'ORPHAN-1',
          a_terminations: [{ object: { device: { id: 999, name: 'Missing' }, name: 'eth0' } }],
          b_terminations: [],
        },
      ],
      contacts: [
        {
          id: 70,
          name: 'Ana Ruiz',
          title: 'IT Manager',
          phone: '503-555-0100',
          email: 'ana@northwind.example',
        },
      ],
      contact_assignments: [{ contact: { id: 70 }, object_type: 'dcim.site', object_id: 10 }],
    };

    const plan = await netboxPlan([textFile('netbox-export.json', JSON.stringify(bundle))], {
      fileName: 'netbox-export.json',
      asOf: '2026-12-06',
    });

    expect(plan.source).toBe('netbox-export');
    expect(plan.asOf).toBe('2026-12-06');
    // Every emitted row must pass the Worker's migrationRowSchema.
    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }

    const clients = plan.rows.filter((row) => row.kind === 'client');
    expect(clients.map((row) => row.name)).toEqual(['Northwind Health']);
    const rooms = plan.rows.filter((row) => row.kind === 'room');
    expect(rooms.map((row) => row.name)).toEqual(['Floor 2 / MDF Closet']);
    const racks = plan.rows.filter((row) => row.kind === 'rack');
    expect(racks).toEqual([expect.objectContaining({ name: 'RK-01', units: 42, role: 'MDF' })]);

    // Racked devices ordered top-down (U42 firewall before U40 switch).
    const items = plan.rows.filter((row) => row.kind === 'item');
    expect(items.map((row) => row.name)).toEqual(['FW-EDGE-01', 'SW-CORE-01']);
    const sw = items[1];
    expect(sw?.ipAddress).toBe('10.10.0.2');
    expect(sw?.macAddress).toBe('00:11:22:33:44:55');
    expect(sw).toMatchObject({
      type: 'switch',
      make: 'Ubiquiti',
      model: 'USW-Pro-24-PoE',
      serial: 'SN-SW-01',
      // CIDR suffix stripped cleanly.
      ipAddress: '10.10.0.2',
      // Virtual interface MAC skipped; physical gi0/1 promoted to primary, sfp+1 to extraMacs.
      macAddress: '00:11:22:33:44:55',
      extraMacs: [{ mac: '00:11:22:33:44:56', label: 'sfp+1' }],
      units: 1,
    });

    const vlans = plan.rows.filter((row) => row.kind === 'vlan');
    expect(vlans).toEqual([
      expect.objectContaining({
        tag: 10,
        name: 'Staff',
        subnet: '10.10.10.0/24',
        notes: 'LAN\nAdditional prefixes: fd00:10::/64',
      }),
    ]);

    const notes = plan.rows.filter((row) => row.kind === 'note').map((row) => row.text);
    expect(notes.some((text) => text.includes('SW-CORE-01 gi0/1 ↔ FW-EDGE-01 port1'))).toBe(true);
    // The rack keeps the order; the unit NetBox names is kept in the device's note.
    expect(notes.some((text) => text.includes('Rack position in NetBox: U40'))).toBe(true);
    expect(notes.some((text) => text.includes('10.99.0.0/16 — Mgmt pool'))).toBe(true);
    expect(
      notes.some((text) => text.includes('Interfaces (NetBox):') && text.includes('disabled')),
    ).toBe(true);

    const contacts = plan.rows.filter((row) => row.kind === 'contact');
    expect(contacts).toEqual([
      expect.objectContaining({
        name: 'Ana Ruiz',
        role: 'IT Manager',
        email: 'ana@northwind.example',
      }),
    ]);

    // Honest warnings for invalid VLAN tag, invalid CIDR, and orphan cable.
    expect(plan.warnings).toHaveLength(3);
  });

  it('reads NetBox CSV tables and DRF paginated JSON inside a ZIP archive', async () => {
    const zipBytes = await zipFixture([
      {
        name: 'netbox_sites.csv',
        data: 'Name,Tenant,Physical address\nClinic A,Acme Dental,42 Oak Rd\n',
      },
      {
        name: 'netbox_devices.json',
        data: JSON.stringify({
          count: 1,
          results: [
            {
              id: 5,
              name: 'AP-LOBBY',
              site: { name: 'Clinic A' },
              role: { name: 'Access Point' },
              primary_ip4: { address: '192.168.1.50/24' },
            },
          ],
        }),
      },
      {
        name: 'unknown_table.csv',
        data: 'Col\nVal\n',
      },
      {
        name: 'broken.json',
        data: '{bad',
      },
    ]);

    const plan = await netboxPlan(
      [
        { name: 'netbox-dump.zip', source: bytesSource(zipBytes) },
        textFile('notes.txt', 'ignored'),
      ],
      { fileName: 'netbox-dump.zip', asOf: '2026-12-06' },
    );

    expect(plan.rows.some((row) => row.kind === 'client' && row.name === 'Acme Dental')).toBe(true);
    expect(plan.rows.some((row) => row.kind === 'property' && row.name === 'Clinic A')).toBe(true);
    expect(
      plan.rows.some(
        (row) => row.kind === 'item' && row.name === 'AP-LOBBY' && row.ipAddress === '192.168.1.50',
      ),
    ).toBe(true);
    expect(plan.warnings.some((w) => w.includes('unknown_table.csv'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('broken.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('notes.txt'))).toBe(true);
  });

  it('covers bare JSON arrays, CSV tables, unowned fallback client, IPv6 primary, and invalid/empty rows', async () => {
    const plan = await netboxPlan(
      [
        textFile('tenants.json', JSON.stringify([{ name: '' }, { id: 2, name: 'Beta Corp' }])),
        textFile(
          'locations.csv',
          'Name,Site,Parent\nIDF 1,Orphan Site,\nCloset B,Orphan Site,Floor 1\n',
        ),
        textFile('racks.csv', 'Name,Site,Location,U height,Role\nRK-2,Orphan Site,IDF 1,24,IDF\n'),
        textFile(
          'devices.json',
          JSON.stringify([
            { name: '' },
            {
              id: 201,
              name: 'UNRACKED-V6',
              site: { name: 'Orphan Site' },
              location: { name: 'IDF 1' },
              primary_ip6: { address: '2001:db8::10/64' },
            },
            {
              id: 202,
              name: 'NO-SITE-DEV',
              primary_ip4: { address: 'not-an-ip' },
            },
          ]),
        ),
        textFile('vlans.csv', 'VID,Name,Site,Tenant\n20,Voice,Orphan Site,\n30,Corp,,Beta Corp\n'),
        textFile(
          'prefixes.csv',
          'Prefix,Site,Tenant,Description\n10.20.0.0/24,Orphan Site,,Voice pool\n10.30.0.0/24,,Beta Corp,Global\n',
        ),
        textFile(
          'contacts.json',
          JSON.stringify([
            { id: 81, name: 'Tenant Contact', email: 'tc@beta.example' },
            { id: 82, name: 'Unassigned Contact', phone: '555-0100' },
          ]),
        ),
        textFile(
          'contact_assignments.json',
          JSON.stringify([{ contact: { id: 81 }, object_type: 'tenancy.tenant', object_id: 2 }]),
        ),
        textFile(
          'cables.csv',
          'Label,Type,Termination A,Termination B\nC-1,cat6,UNRACKED-V6:eth0,NO-SITE-DEV:eth1\n',
        ),
        textFile(
          'interfaces.csv',
          'Device,Name,Type,MAC Address,Description\nUNRACKED-V6,eth0,1000base-t,aa:bb:cc:00:11:22,LAN\nUNRACKED-V6,lag0,lag,aa:bb:cc:00:11:99,Bond\n',
        ),
        textFile('untyped-array.json', JSON.stringify([{ z: 1 }])),
        textFile('primitive.json', '42'),
        textFile('empty.json', JSON.stringify({ other: 1 })),
      ],
      { fileName: 'netbox-multi', asOf: '2026-12-06' },
    );

    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    // Lazy fallback client emitted because Orphan Site has no tenant.
    expect(plan.rows.some((r) => r.kind === 'client' && r.name === 'NetBox import')).toBe(true);
    expect(
      plan.rows.some(
        (r) =>
          r.kind === 'item' &&
          r.name === 'UNRACKED-V6' &&
          r.ipAddress === '2001:db8::10' &&
          r.macAddress === 'aa:bb:cc:00:11:22',
      ),
    ).toBe(true);
    expect(plan.rows.some((r) => r.kind === 'contact' && r.name === 'Tenant Contact')).toBe(true);
    expect(plan.warnings.some((w) => w.includes('untyped-array.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('primitive.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('empty.json'))).toBe(true);
  });
});
