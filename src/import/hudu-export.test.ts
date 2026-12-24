// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { bytesSource } from '../../shared/zip.ts';
import {
  HUDU_IPAM_JSON,
  HUDU_RACKS_JSON,
  HUDU_WEBSITES_JSON,
  huduExport,
} from './fixtures/hudu-export.ts';
import { type HuduFile, huduPlan } from './hudu-export.ts';
import { planCounts } from './migration.ts';

// A Hudu export read into a plan: its companies, its assets by what their
// layout is (people, devices, licenses, anything else), the knowledge base, the
// passwords, and from the API's JSON beside it the racks with their devices in
// order, the IPAM's VLANs and networks, and the monitored websites with their
// expiry dates.

const encoder = new TextEncoder();
const OPTIONS = { fileName: 'hudu.zip', asOf: '2026-11-01' };

function json(name: string, text: string): HuduFile {
  return { name, source: bytesSource(encoder.encode(text)) };
}

async function files(): Promise<HuduFile[]> {
  return [
    { name: 'hudu-export.zip', source: bytesSource(await huduExport()) },
    json('racks.json', HUDU_RACKS_JSON),
    json('ipam.json', HUDU_IPAM_JSON),
    json('websites.json', HUDU_WEBSITES_JSON),
  ];
}

describe('huduPlan', () => {
  it('reads companies, assets by layout, articles, passwords, racks, IPAM, and websites', async () => {
    const plan = await huduPlan(await files(), OPTIONS);
    expect(planCounts(plan)).toEqual({
      client: 2,
      note: 5,
      property: 2,
      room: 1,
      rack: 1,
      contact: 1,
      item: 3,
      article: 2,
      record: 3,
      vlan: 2,
      vault: 2,
    });
    expect(plan.warnings).toContain(
      'relations.csv was left out: a relation between two records is linked by hand',
    );
    expect(plan.warnings).toContain(
      'The article "Company handbook" belongs to Hudu\'s central knowledge base, not a company, so it was left out',
    );
  });

  it('puts racked devices in their rack top down, and the rest unplaced in the company’s site', async () => {
    const plan = await huduPlan(await files(), OPTIONS);
    expect(plan.rows).toContainEqual(
      expect.objectContaining({
        kind: 'property',
        ref: 'hudu:company:1:site',
        name: '12 Market St',
        city: 'Springfield',
      }),
    );
    expect(plan.rows).toContainEqual({
      kind: 'room',
      ref: 'hudu:company:1:site:room',
      parent: 'hudu:company:1:site',
      name: 'Imported — to sort',
    });
    expect(plan.rows).toContainEqual(
      expect.objectContaining({ kind: 'rack', ref: 'hudu:rack:61', units: 12 }),
    );
    const items = plan.rows.filter((row) => row.kind === 'item');
    expect(items.map((row) => [row.name, row.rack ?? '', row.units ?? null])).toEqual([
      ['Core switch', 'hudu:rack:61', 1],
      ['Edge firewall', 'hudu:rack:61', 2],
      ['Backup NAS', '', null],
    ]);
    expect(items[1]).toMatchObject({
      type: 'firewall',
      make: 'Fortinet',
      serial: 'FGT60F002',
      ipAddress: '192.0.2.1',
    });
    // A reserved span with no device is kept as a note on the rack.
    expect(plan.rows).toContainEqual({
      kind: 'note',
      parent: 'hudu:rack:61',
      text: 'Units 1–2: UPS',
    });
  });

  it('turns a network on a VLAN into that VLAN with its subnet, and one on none into a note', async () => {
    const plan = await huduPlan(await files(), OPTIONS);
    const vlans = plan.rows.filter((row) => row.kind === 'vlan');
    expect(vlans.map((row) => [row.tag, row.name, row.subnet ?? ''])).toEqual([
      [10, 'Staff', '10.1.10.0/24'],
      [20, 'Voice', ''],
    ]);
    expect(plan.rows).toContainEqual({
      kind: 'note',
      parent: 'hudu:company:1',
      text: 'Network 10.1.99.0/24: Guest — Captive portal',
    });
  });

  it('reads a monitored website as a domain record with its expiry, and its certificate beside it', async () => {
    const plan = await huduPlan(await files(), OPTIONS);
    const records = plan.rows.filter((row) => row.kind === 'record');
    expect(records.map((row) => [row.recordKind, row.name, row.expiresOn])).toEqual([
      ['licence', 'Office suite', '2027-06-30'],
      ['domain', 'acme-dental.example', '2027-04-01'],
      ['ssl_certificate', 'acme-dental.example', '2026-12-15'],
    ]);
    const vault = plan.rows.filter((row) => row.kind === 'vault');
    expect(vault.map((row) => [row.label, row.link ?? ''])).toEqual([
      ['Firewall admin', 'hudu:asset:8101'],
      ['Registrar', ''],
    ]);
  });

  it('refuses files with no companies, and says which JSON it could not use', async () => {
    await expect(huduPlan([json('racks.json', HUDU_RACKS_JSON)], OPTIONS)).rejects.toThrow(
      /No companies found/u,
    );
    const plan = await huduPlan(
      [...(await files()), json('mystery.json', '{"widgets": []}'), json('broken.json', '{')],
      OPTIONS,
    );
    expect(plan.warnings).toContain(
      'mystery.json holds none of the lists a Hudu export has, so it was left out',
    );
    expect(plan.warnings).toContain('broken.json is not valid JSON, so it was left out');
  });
});

describe('huduPlan, from the API’s JSON and loose CSVs', () => {
  const companies = JSON.stringify([
    { id: 1, name: 'Acme', meta: { ignored: true } },
    { name: 'Bright' },
    { id: 3, name: '' },
  ]);
  const assets = JSON.stringify({
    assets: [
      {
        id: 10,
        company_id: 1,
        asset_layout_name: 'Office Locations',
        name: 'Annex',
        fields: [{ label: 'City', value: 'Shelbyville' }],
      },
      { company_name: 'Bright', asset_type: 'Branch Office', name: 'Downtown' },
      {
        id: 11,
        company_name: 'Acme',
        asset_type: 'People',
        name: 'Sam',
        fields: [{ label: 'Email', value: 'sam@acme.example' }],
      },
      {
        id: 12,
        company_name: 'Acme',
        asset_type: 'SSL Certs',
        name: '',
        fields: [{ label: 'Expires', value: '2027-01-31' }],
      },
      {
        id: 13,
        company_name: 'Acme',
        asset_type: 'Contracts',
        name: 'MSA',
        fields: [{ label: 'Key', value: 'K-1' }],
      },
      { id: 16, company_name: 'Acme', asset_type: 'Domains', name: 'acme.example' },
      { id: 17, company_name: 'Acme', asset_type: 'Licenses', name: 'AV' },
      {
        id: 14,
        company_name: 'Acme',
        asset_type: 'Gizmos',
        name: 'Thing',
        fields: [{ label: 'Serial', value: 'G-1' }],
      },
      {
        company_name: 'Acme',
        asset_type: 'Gizmos',
        name: '',
        fields: [{ label: 'Color', value: 'Blue\nish' }],
      },
      { id: 15, company_name: 'Nobody', asset_type: 'Servers', name: 'Ghost' },
      {
        company_name: 'Acme',
        asset_type: 'Servers',
        name: 'Unnumbered',
        fields: [{ label: 'IP address', value: 'not-an-ip' }],
      },
    ],
  });
  const racks = JSON.stringify({
    rack_storages: [
      { id: 70, company_id: 1, location_id: 10, name: '', height: 0 },
      { id: 71, company_name: 'Nobody' },
    ],
    rack_storage_items: [{ rack_storage_id: 70, asset_id: 14, start_unit: 5, end_unit: 3 }],
  });
  const rest = JSON.stringify({
    articles: [{ company_name: 'Bright', name: '', content: '<p>Hi</p>' }],
    websites: [
      { id: 1, company_name: 'Acme', name: 'https://acme.example/login' },
      { id: 2, company_name: 'Acme', name: 'http://[bad' },
      { id: 3, company_name: 'Nobody', name: 'x.example' },
      { id: 4, company_name: 'Acme', name: ' ' },
    ],
    vlans: [
      { id: 1, company_name: 'Acme', vlan_id: 5000, name: 'Huge' },
      { id: 2, company_name: 'Acme', vlan_id: 30, name: '' },
      { id: 3, company_name: 'Acme', vlan_id: 30, name: 'Dup' },
      { id: 4, company_name: 'Nobody', vlan_id: 40 },
      { id: 5, company_name: 'Acme', vlan_id: 50 },
    ],
    networks: [
      { company_name: 'Acme', address: '10.9.0.0/24', vlan_id: 1 },
      { company_name: 'Acme', address: '10.3.0.0/24', vlan_id: 2, name: 'Lab' },
      { company_name: 'Acme', address: 'bad', vlan_id: 3 },
      { company_name: 'Nobody', address: 'x', vlan_id: 4 },
    ],
    asset_passwords: [
      { name: 'Ghost login', company_name: 'Nobody', password: 'x' },
      { name: '', company_name: 'Acme', password: 'y' },
    ],
  });

  it('reads bare and keyed JSON lists, every layout shape, and refuses what has no company', async () => {
    const plan = await huduPlan(
      [
        json('companies.json', companies),
        json('assets.json', assets),
        json('racks.json', racks),
        json('everything-else.json', rest),
        json('clients.csv', 'name\nCarbon\n'),
        json('Printers.csv', 'name,company name,serial\nLaser,Acme,P-1\n'),
        json('other.json', '[1, 2]'),
      ],
      OPTIONS,
    );
    const named = (kind: string) =>
      plan.rows
        .filter((row) => row.kind === kind)
        .map((row) => ('name' in row ? row.name : 'title' in row ? row.title : ''));
    expect(named('client')).toEqual(['Acme', 'Bright', 'Carbon']);
    expect(plan.rows).toContainEqual(
      expect.objectContaining({ kind: 'property', ref: 'hudu:location:10', city: 'Shelbyville' }),
    );
    expect(plan.rows).toContainEqual(
      expect.objectContaining({ kind: 'property', ref: 'hudu:location:downtown' }),
    );
    expect(plan.rows).toContainEqual(
      expect.objectContaining({ kind: 'contact', name: 'Sam', email: 'sam@acme.example' }),
    );
    expect(
      plan.rows
        .filter((row) => row.kind === 'record')
        .map((row) => [row.recordKind, row.name, row.identifier, row.expiresOn]),
    ).toEqual([
      ['ssl_certificate', 'SSL Certs', '', '2027-01-31'],
      ['contract', 'MSA', 'K-1', ''],
      ['domain', 'acme.example', '', ''],
      ['licence', 'AV', '', ''],
      ['domain', 'acme.example', 'https://acme.example/login', ''],
      ['domain', 'http://[bad', '', ''],
    ]);
    expect(plan.rows).toContainEqual(
      expect.objectContaining({
        kind: 'rack',
        ref: 'hudu:rack:70',
        name: 'Rack 70',
        units: null,
        parent: 'hudu:location:10:room',
      }),
    );
    const items = plan.rows.filter((row) => row.kind === 'item');
    expect(items.map((row) => [row.name, row.rack, row.units, row.ipAddress])).toEqual([
      ['Thing', 'hudu:rack:70', null, ''],
      ['Unnumbered', '', null, ''],
      ['Laser', '', null, ''],
    ]);
    expect(named('article')).toEqual(['Gizmos: untitled', 'Untitled article']);
    expect(plan.rows).toContainEqual(
      expect.objectContaining({ kind: 'article', body: '- **Color:** Blue ish\n' }),
    );
    expect(
      plan.rows.filter((row) => row.kind === 'vlan').map((row) => [row.tag, row.name]),
    ).toEqual([
      [30, 'Lab'],
      [50, 'VLAN 50'],
    ]);
    expect(plan.rows).toContainEqual({
      kind: 'note',
      parent: 'hudu:company:1',
      text: 'Network 10.9.0.0/24: From Hudu IPAM',
    });
    expect(plan.rows).toContainEqual({
      kind: 'note',
      parent: 'hudu:company:1',
      text: 'Network bad: From Hudu IPAM',
    });
    expect(plan.warnings).toEqual(
      expect.arrayContaining([
        'other.json holds none of the lists a Hudu export has, so it was left out',
        'The Servers asset "Ghost" names no company in the export, so it was left out',
        'The password "Ghost login" names no company in the export, so it was left out',
        'Password row 2 (Row 2): It has no name, address, or username to call it by',
      ]),
    );
  });

  it('refuses a .zip that is not an archive, in words', async () => {
    await expect(huduPlan([json('export.zip', 'plain text')], OPTIONS)).rejects.toThrow(
      /^export\.zip: /u,
    );
  });
});
