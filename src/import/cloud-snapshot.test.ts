// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { migrationRowSchema } from '../../shared/schemas/import-batch.ts';
import { bytesSource } from '../../shared/zip.ts';
import { cloudSnapshotPlan } from './cloud-snapshot.ts';
import type { ExportFile } from './migration.ts';

const encoder = new TextEncoder();

function textFile(name: string, content: string): ExportFile {
  return { name, source: bytesSource(encoder.encode(content)) };
}

describe('cloudSnapshotPlan', () => {
  it('plans Microsoft 365 / Entra Graph JSON & CSV into schema-valid "as of" review rows', async () => {
    const graphBundle = {
      users: [
        {
          displayName: 'Elena Vance',
          mail: 'elena@contoso.example',
          jobTitle: 'Office Manager',
          department: 'Operations',
          businessPhones: ['503-555-0140'],
          accountEnabled: true,
        },
        {
          displayName: 'Former Staff',
          userPrincipalName: 'former@contoso.example',
          accountEnabled: false,
        },
      ],
      subscribedSkus: [
        {
          skuId: 'sku-bp-1',
          skuPartNumber: 'SPB',
          capabilityStatus: 'Enabled',
          consumedUnits: 18,
          prepaidUnits: { enabled: 25 },
        },
      ],
      domains: [
        {
          id: 'contoso.example',
          isVerified: true,
          isDefault: true,
          authenticationType: 'Managed',
        },
      ],
      managedDevices: [
        {
          id: 'intune-42',
          deviceName: 'FRONT-DESK-PC',
          manufacturer: 'Lenovo',
          model: 'ThinkCentre M70q',
          serialNumber: 'PF3ABC99',
          operatingSystem: 'Windows',
          osVersion: '10.0.22631',
          wiFiMacAddress: 'AA-BB-CC-11-22-33',
          ethernetMacAddress: 'AA-BB-CC-11-22-34',
          userPrincipalName: 'elena@contoso.example',
          complianceState: 'compliant',
        },
      ],
    };

    const plan = await cloudSnapshotPlan(
      [textFile('m365-tenant.json', JSON.stringify(graphBundle))],
      { source: 'm365-snapshot', fileName: 'm365-tenant.json', asOf: '2026-12-06' },
    );
    expect(plan.source).toBe('m365-snapshot');
    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }

    const contacts = plan.rows.filter((row) => row.kind === 'contact');
    expect(contacts).toEqual([
      expect.objectContaining({
        name: 'Elena Vance',
        email: 'elena@contoso.example',
        role: 'Office Manager · Operations',
        phone: '503-555-0140',
      }),
      expect.objectContaining({ name: 'Former Staff', role: 'disabled' }),
    ]);

    const records = plan.rows.filter((row) => row.kind === 'record');
    expect(records).toEqual([
      expect.objectContaining({
        recordKind: 'licence',
        name: 'SPB',
        renewalNotes: expect.stringContaining('as of 2026-12-06'),
      }),
      expect.objectContaining({
        recordKind: 'domain',
        name: 'contoso.example',
        renewalNotes: expect.stringContaining('Verified · Primary'),
      }),
    ]);
    expect(records[0]?.renewalNotes).toContain('18 of 25 assigned');

    const device = plan.rows.find((row) => row.kind === 'item');
    expect(device).toMatchObject({
      name: 'FRONT-DESK-PC',
      make: 'Lenovo',
      model: 'ThinkCentre M70q',
      serial: 'PF3ABC99',
      firmware: 'Windows 10.0.22631',
      macAddress: 'aa:bb:cc:11:22:33',
      extraMacs: [{ mac: 'aa:bb:cc:11:22:34', label: 'Ethernet' }],
    });
  });

  it('aggregates Google Workspace license assignments, ChromeOS devices, and Admin CSVs', async () => {
    const usersCsv = [
      'First Name [Required],Last Name [Required],Email Address [Required],Org Unit Path,Status,Work Phone',
      'Sam,Patel,sam@bright.example,/Clinic,Active,503-555-0188',
    ].join('\n');
    const licensesJson = JSON.stringify({
      items: [
        {
          userId: 'u1',
          skuId: '1010020028',
          skuName: 'Business Plus',
          productName: 'Google Workspace',
        },
        {
          userId: 'u2',
          skuId: '1010020028',
          skuName: 'Business Plus',
          productName: 'Google Workspace',
        },
      ],
    });
    const chromeJson = JSON.stringify({
      chromeosdevices: [
        {
          deviceId: 'cb-1',
          annotatedAssetId: 'KIOSK-01',
          model: 'Acer Chromebox CXI5',
          serialNumber: 'NXCB1001',
          osVersion: '130.0.6723',
          ethernetMacAddress: '0011223344aa',
          lastKnownNetwork: [{ ipAddress: '10.20.0.44' }],
        },
      ],
    });
    const plan = await cloudSnapshotPlan(
      [
        textFile('gws-users.csv', usersCsv),
        textFile('gws-licenses.json', licensesJson),
        textFile('chromeos.json', chromeJson),
        textFile('bad.json', '{broken'),
      ],
      { source: 'google-workspace-snapshot', fileName: 'gws-bundle', asOf: '2026-12-06' },
    );

    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    expect(plan.rows.find((row) => row.kind === 'contact')).toMatchObject({
      name: 'Sam Patel',
      email: 'sam@bright.example',
      role: '/Clinic',
    });
    const license = plan.rows
      .filter((row) => row.kind === 'record')
      .find((row) => row.recordKind === 'licence');
    expect(license?.name).toBe('Google Workspace — Business Plus');
    expect(license?.renewalNotes).toContain('2 assigned');
    expect(license?.renewalNotes).toContain('as of 2026-12-06');
    expect(plan.rows.find((row) => row.kind === 'item')).toMatchObject({
      name: 'KIOSK-01',
      ipAddress: '10.20.0.44',
      macAddress: '00:11:22:33:44:aa',
    });
    expect(plan.warnings).toHaveLength(1);
  });

  it('infers single-endpoint @odata.context, CSV headers, bare arrays, duplicate MACs, license count variants, and warnings', async () => {
    const plan = await cloudSnapshotPlan(
      [
        // Single Graph `{ value }` files inferred via @odata.context.
        textFile(
          'ep1.json',
          JSON.stringify({
            '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users',
            value: [
              {},
              {
                name: { givenName: 'Mia', familyName: 'Tan' },
                primaryEmail: 'mia@example.test',
                organizations: [{ title: 'Lead', department: 'IT' }],
                phones: [{ value: '503-555-0155' }],
                orgUnitPath: '/',
              },
              { primaryEmail: 'onlymail@example.test', phones: [{ address: '503-555-0156' }, ''] },
            ],
          }),
        ),
        textFile(
          'ep2.json',
          JSON.stringify({
            '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#subscribedSkus',
            value: [
              {},
              { skuPartNumber: 'ONLY_ENABLED', prepaidUnits: { enabled: 10 } },
              { skuPartNumber: 'ONLY_CONSUMED', consumedUnits: 4 },
              { skuPartNumber: 'BARE_SKU' },
            ],
          }),
        ),
        textFile(
          'ep3.json',
          JSON.stringify({
            '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#domains',
            value: [{}, { domainName: 'unverified.example', isVerified: false }],
          }),
        ),
        textFile(
          'ep4.json',
          JSON.stringify({
            '@odata.context':
              'https://graph.microsoft.com/v1.0/$metadata#deviceManagement/managedDevices',
            value: [
              {},
              {
                model: 'Latitude 5440',
                wiFiMacAddress: 'AA:BB:CC:DD:EE:FF',
                ethernetMacAddress: 'aa-bb-cc-dd-ee-ff',
                lastKnownNetwork: [{ ipAddress: 'not-an-ip' }],
              },
              { serialNumber: 'SN-ONLY-1', macAddress: 'not-a-mac' },
            ],
          }),
        ),
        // Bare array classified by name, plus CSVs classified strictly by headers.
        textFile('members.json', JSON.stringify([{ displayName: 'Bare User', suspended: true }])),
        textFile('h1.csv', 'Domain Name,Verified,Primary\ncsv.example,true,true\n'),
        textFile('h2.csv', 'SKU Part Number,Consumed Units,Total\nE3,5,10\n'),
        textFile(
          'h3.csv',
          'Device Name,Serial Number,Operating System,OS Version\nMBP-1,C02X,macOS,15.1\n',
        ),
        textFile('h4.csv', 'Email Address,Display Name,Status\nx@y.test,X Y,suspended\n'),
        textFile('unknown.csv', 'Alpha,Beta\n1,2\n'),
        // Warnings for unclassifiable JSON shapes and unsupported file extension.
        textFile('list.json', JSON.stringify([{ a: 1 }])),
        textFile('primitive.json', '123'),
        textFile('unrecognized.json', JSON.stringify({ value: [{}] })),
        textFile('notes.txt', 'skip'),
      ],
      { source: 'm365-snapshot', fileName: 'm365.zip', asOf: '2026-12-06' },
    );

    for (const row of plan.rows) {
      expect(() => z.parse(migrationRowSchema, row)).not.toThrow();
    }
    const skuNotes = plan.rows
      .filter((r) => r.kind === 'record')
      .filter((r) => r.recordKind === 'licence')
      .map((r) => `${r.name}:${r.renewalNotes ?? ''}`);
    expect(skuNotes.some((s) => s.includes('ONLY_ENABLED') && s.includes('10 enabled'))).toBe(true);
    expect(skuNotes.some((s) => s.includes('ONLY_CONSUMED') && s.includes('4 assigned'))).toBe(
      true,
    );
    expect(skuNotes.some((s) => s.startsWith('BARE_SKU:'))).toBe(true);
    // Duplicate Wi-Fi / Ethernet MAC is deduplicated into primary alone.
    const lat = plan.rows.find((r) => r.kind === 'item' && r.name === 'Latitude 5440');
    expect(lat).toMatchObject({ macAddress: 'aa:bb:cc:dd:ee:ff', ipAddress: '' });
    expect(lat && 'extraMacs' in lat ? lat.extraMacs : undefined).toBeUndefined();
    expect(plan.warnings.some((w) => w.includes('user row with no display name'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('device row with no name'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('unknown.csv'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('list.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('primitive.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('unrecognized.json'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('notes.txt'))).toBe(true);
  });
});
