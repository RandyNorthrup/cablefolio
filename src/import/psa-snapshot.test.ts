// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { migrationRowSchema } from '../../shared/schemas/import-batch.ts';
import { bytesSource } from '../../shared/zip.ts';
import { psaSnapshotPlan } from './psa-snapshot.ts';
import type { ExportFile } from './migration.ts';

const encoder = new TextEncoder();

function textFile(name: string, content: string): ExportFile {
  return { name, source: bytesSource(encoder.encode(content)) };
}

describe('psaSnapshotPlan', () => {
  it('plans a HaloPSA JSON snapshot (clients, sites, users, assets, tickets) into V1 review rows', async () => {
    const halo = {
      clients: [{ id: 10, name: 'Cascade Medical' }],
      sites: [
        {
          id: 100,
          client_id: 10,
          name: 'East Clinic',
          delivery_address: {
            line1: '500 River Rd',
            line3: 'Bend',
            line4: 'OR',
            postcode: '97701',
          },
        },
      ],
      users: [
        {
          id: 500,
          client_id: 10,
          site_id: 100,
          name: 'Dr. Priya Nair',
          title: 'Director',
          emailaddress: 'priya@cascade.example',
          phonenumber: '541-555-0112',
        },
      ],
      assets: [
        {
          id: 900,
          client_id: 10,
          site_id: 100,
          inventory_number: 'FW-EAST-01',
          assettype_name: 'Firewall',
          manufacturer_name: 'Fortinet',
          model: 'FortiGate 40F',
          serial: 'FGT40F-1234',
          ip_address: '10.50.0.1/24',
          mac_address: '00:09:0f:11:22:33',
        },
      ],
      tickets: [
        {
          id: 4821,
          client_id: 10,
          site_id: 100,
          summary: 'Replace UPS battery',
          status_name: 'Open',
        },
      ],
    };

    const plan = await psaSnapshotPlan([textFile('halopsa.json', JSON.stringify(halo))], {
      source: 'halopsa-snapshot',
      fileName: 'halopsa.json',
      asOf: '2026-12-06',
    });
    expect(plan.source).toBe('halopsa-snapshot');
    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    expect(plan.rows.filter((row) => row.kind === 'client').map((r) => r.name)).toEqual([
      'Cascade Medical',
    ]);
    expect(plan.rows.find((row) => row.kind === 'property')).toMatchObject({
      name: 'East Clinic',
      addressLine1: '500 River Rd',
      city: 'Bend',
    });
    expect(plan.rows.find((row) => row.kind === 'item')).toMatchObject({
      name: 'FW-EAST-01',
      type: 'firewall',
      ipAddress: '10.50.0.1',
      macAddress: '00:09:0f:11:22:33',
    });
    const ticketNote = plan.rows
      .filter((row) => row.kind === 'note')
      .find((row) => row.text.includes('HALO-4821'));
    expect(ticketNote).toBeDefined();
    expect(ticketNote?.text).toContain('Replace UPS battery');
    expect(ticketNote?.text).toContain('as of 2026-12-06');
  });

  it('plans a Syncro JSON + CSV snapshot including customer primary site and ticket codes', async () => {
    const syncro = {
      customers: [
        {
          id: 7,
          business_name: 'Harbor Legal',
          fullname: 'Marco Bell',
          email: 'marco@harbor.example',
          phone: '206-555-0190',
          address: '88 Pier Ave',
          city: 'Seattle',
          state: 'WA',
          zip: '98101',
        },
      ],
      assets: [
        {
          id: 33,
          customer_id: 7,
          name: 'SW-RECEPTION',
          asset_type: 'Switch',
          asset_serial: 'USW-8821',
          properties: { manufacturer: 'Ubiquiti', model: 'USW-Lite-16-PoE', ip: '192.168.10.2' },
        },
      ],
      tickets: [{ number: 904, customer_id: 7, subject: 'Printer VLAN drop', status: 'Resolved' }],
    };

    const plan = await psaSnapshotPlan(
      [textFile('syncro.json', JSON.stringify(syncro)), textFile('bad.json', 'not json')],
      { source: 'syncro-snapshot', fileName: 'syncro.json', asOf: '2026-12-06' },
    );
    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    expect(plan.rows.find((row) => row.kind === 'property')).toMatchObject({
      name: 'Harbor Legal — Main site',
      city: 'Seattle',
    });
    expect(plan.rows.find((row) => row.kind === 'contact')).toMatchObject({
      name: 'Marco Bell',
      role: 'Primary contact',
    });
    expect(plan.rows.find((row) => row.kind === 'item')).toMatchObject({
      name: 'SW-RECEPTION',
      type: 'switch',
      serial: 'USW-8821',
      ipAddress: '192.168.10.2',
    });
    expect(
      plan.rows.some(
        (row) => row.kind === 'note' && row.text.includes('SYNC-904 — Printer VLAN drop'),
      ),
    ).toBe(true);
    expect(plan.warnings).toHaveLength(1);
  });

  it('handles bare JSON arrays, CSV header fallback, fallback unplaced sites, client dedupe, and warning paths', async () => {
    const plan = await psaSnapshotPlan(
      [
        // Bare JSON arrays classified by filename across all 5 PSA buckets.
        textFile(
          'clients.json',
          JSON.stringify([
            { name: '' },
            { id: 'c1', name: 'Oak Clinic' },
            { id: 'c1-alias', name: 'oak clinic' },
          ]),
        ),
        textFile(
          'locations.json',
          JSON.stringify([
            { name: '' },
            { id: '', client_name: 'Oak Clinic', name: 'Annex', address: '12 Elm' },
          ]),
        ),
        textFile(
          'contacts.json',
          JSON.stringify([
            { name: '' },
            {
              client_id: 'c1',
              firstname: 'Lee',
              surname: 'Cho',
              mobilenumber: '503-555-0101',
              email: 'lee@oak.example',
            },
          ]),
        ),
        textFile(
          'devices.json',
          JSON.stringify([
            { name: '' },
            {
              client_name: 'No Site Co',
              name: 'UNPLACED-1',
              ip_address: 'bad-ip',
              mac_address: 'bad',
            },
            { client_name: 'No Site Co', key_field: 'UNPLACED-2', site_name: 'Branch B' },
            { client_name: 'No Site Co', name: 'UNPLACED-3', site_name: 'branch b' },
            { client_name: 'No Site Co', name: 'UNPLACED-4' },
          ]),
        ),
        textFile(
          'tickets.json',
          JSON.stringify([
            { id: '', summary: '' },
            { client_id: 'c1', number: '', summary: 'Cable label cleanup' },
          ]),
        ),
        // Unclassified CSV tables inferred by column headers.
        textFile('a.csv', 'Business Name,Address 1,City\nPine Dental,7 Cedar,Boise\n'),
        textFile(
          'b.csv',
          'Inventory Number,Asset Serial,Client Name,Notes\nAP-1,SN-9,Pine Dental,Hall\n',
        ),
        textFile('c.csv', 'Subject,Client Name,Status\nCheck PoE,Pine Dental,New\n'),
        textFile('unknown.csv', 'Foo,Bar\n1,2\n'),
        // Unrecognized JSON shapes & non-JSON/CSV file.
        textFile('mystery.json', JSON.stringify([{ x: 1 }])),
        textFile('scalar.json', '"hello"'),
        textFile('empty-obj.json', JSON.stringify({ unrelated: [] })),
        textFile('readme.txt', 'ignore me'),
      ],
      { source: 'halopsa-snapshot', fileName: 'bundle.zip', asOf: '2026-12-06' },
    );

    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    expect(plan.rows.some((r) => r.kind === 'contact' && r.name === 'Lee Cho')).toBe(true);
    expect(plan.rows.some((r) => r.kind === 'property' && r.name === 'Annex')).toBe(true);
    expect(plan.rows.some((r) => r.kind === 'property' && r.name === 'Branch B')).toBe(true);
    expect(plan.rows.some((r) => r.kind === 'item' && r.name === 'AP-1')).toBe(true);
    expect(plan.warnings.some((w) => w.includes('client row with no name'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('asset with no name'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('unknown.csv'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('mystery.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('scalar.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('empty-obj.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('readme.txt'))).toBe(true);
  });
});
