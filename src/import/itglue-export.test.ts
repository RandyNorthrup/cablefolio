// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { zipFixture } from '../../shared/zip-fixture.ts';
import { bytesSource, openZip } from '../../shared/zip.ts';
import { itGlueExport } from './fixtures/itglue-export.ts';
import { exportDate, itGluePlan } from './itglue-export.ts';
import { planCounts } from './migration.ts';

// The IT Glue account export read into a plan: organizations, locations,
// contacts, configurations, passwords, domains, certificates, documents,
// flexible assets, and attachments, each a row in the order the Worker must
// meet them, with nothing that runs carried into an article and every entry of
// a hostile archive left out by name.

const OPTIONS = { fileName: 'export.zip', asOf: '2026-11-01', withFiles: true };

async function plan(hostile = false) {
  return await itGluePlan(await openZip(bytesSource(await itGlueExport({ hostile }))), OPTIONS);
}

describe('itGluePlan', () => {
  it('reads every kind of the export into rows, parents before what they hold', async () => {
    const result = await plan();
    expect(planCounts(result)).toEqual({
      client: 2,
      note: 7,
      property: 3,
      contact: 2,
      item: 3,
      vault: 3,
      record: 3,
      article: 2,
      attachment: 3,
    });
    // Every parent a row names comes before it.
    const seen = new Set<string>(['']);
    for (const row of result.rows) {
      expect(seen.has(row.parent ?? ''), `${row.kind} under ${row.parent ?? ''}`).toBe(true);
      if (row.ref !== undefined && row.ref !== '') {
        seen.add(row.ref);
      }
    }
    expect(result.rows.slice(0, 2)).toEqual([
      { kind: 'client', ref: 'itglue:organization:101', name: 'Acme Dental' },
      {
        kind: 'note',
        parent: 'itglue:organization:101',
        text: 'Organization type: Customer\nStatus: Active\nShort name: ACME\nDescription: Three-chair dental practice\nQuick notes: Alarm code is with the office manager',
      },
    ]);
  });

  it('files a configuration in its location, or in the organization’s unplaced property, with its facts', async () => {
    const result = await plan();
    const items = result.rows.filter((row) => row.kind === 'item');
    expect(items.map((row) => [row.name, row.parent, row.type])).toEqual([
      ['Core switch', 'itglue:location:201', 'switch'],
      ['Front desk PC', 'itglue:organization:101:unplaced', 'computer'],
      ['Clinic firewall', 'itglue:location:202', 'firewall'],
    ]);
    const core = items[0];
    expect(core).toMatchObject({
      ref: 'itglue:configuration:1001',
      macAddress: '00:11:22:33:44:01',
      ipAddress: '10.1.0.2',
      warrantyEnds: '2029-02-01',
      firmware: 'IOS-XE 17.9',
    });
    // A primary IP that is not an address is kept as a fact, not refused.
    expect(items[2]).toMatchObject({ ipAddress: '' });
    expect(items[2]?.kind === 'item' ? items[2].extras : []).toContainEqual({
      key: 'Primary IP',
      value: 'not-an-ip',
    });
    expect(result.rows).toContainEqual({
      kind: 'property',
      ref: 'itglue:organization:101:unplaced',
      parent: 'itglue:organization:101',
      name: 'Imported devices',
    });
  });

  it('relates a password to its configuration, and turns flexible assets into records or articles', async () => {
    const result = await plan();
    const vault = result.rows.filter((row) => row.kind === 'vault');
    expect(vault.map((row) => [row.label, row.parent, row.link ?? ''])).toEqual([
      ['Core switch admin', 'itglue:organization:101', 'itglue:configuration:1001'],
      ['Domain registrar', 'itglue:organization:101', ''],
      ['ISP portal', 'itglue:organization:102', ''],
    ]);
    const records = result.rows.filter((row) => row.kind === 'record');
    expect(records.map((row) => [row.recordKind, row.name, row.expiresOn])).toEqual([
      ['domain', 'acme-dental.example', '2027-03-01'],
      ['ssl_certificate', 'portal.bright-clinic.example', '2026-12-31'],
      ['licence', 'Endpoint protection', '2027-01-15'],
    ]);
    const wireless = result.rows.find((row) => row.kind === 'article' && row.folder === 'wireless');
    expect(wireless).toMatchObject({
      title: 'wireless: Staff Wi-Fi',
      body: '- **name:** Staff Wi-Fi\n- **SSID:** Acme-Staff\n- **Security:** WPA2-Enterprise\n- **VLAN:** 20\n- **Notes:** Radius on the DC\n',
    });
  });

  it('turns a document into an article with nothing that runs, and its files into files', async () => {
    const result = await plan();
    const document = result.rows.find(
      (row) => row.kind === 'article' && row.title === 'Reboot order',
    );
    expect(document).toMatchObject({ parent: 'itglue:organization:101', folder: 'Runbooks' });
    const body = document?.kind === 'article' ? (document.body ?? '') : '';
    expect(body).toContain('# Reboot order');
    expect(body).toContain('1. Modem');
    expect(body).toContain('Firewall | 2 min');
    expect(body).not.toMatch(/alert|steal|script|onclick/u);
    expect(result.files.map((file) => [file.name, file.parent])).toEqual([
      ['diagram.txt', 'itglue:organization:101'],
      ['switch-manual.pdf', 'itglue:configuration:1001'],
      ['setup.exe', 'itglue:configuration:1001'],
    ]);
    expect(new TextDecoder().decode(await result.files[1]?.read())).toMatch(/^%PDF/u);
  });

  it('leaves out every entry a hostile archive carries, by name, and plans the rest', async () => {
    const result = await plan(true);
    expect(result.refused.map((entry) => entry.reason)).toEqual([
      'its name climbs out of the archive',
      'it is encrypted; export again without a password',
      expect.stringMatching(/zip bomb/u) as string,
    ]);
    expect(planCounts(result).client).toBe(2);
  });

  it('refuses an archive that is not an IT Glue export, and plans one without files when asked', async () => {
    const other = await zipFixture([{ name: 'readme.txt', data: 'not an export' }]);
    await expect(itGluePlan(await openZip(bytesSource(other)), OPTIONS)).rejects.toThrow(
      /no organizations.csv/u,
    );
    const bare = await itGluePlan(await openZip(bytesSource(await itGlueExport())), {
      ...OPTIONS,
      withFiles: false,
    });
    expect(bare.files).toEqual([]);
    const minimal = await zipFixture([
      { name: 'organizations.csv', data: 'id,name\n9,Solo Org\n' },
    ]);
    const solo = await itGluePlan(await openZip(bytesSource(minimal)), OPTIONS);
    expect(solo.warnings).toContain(
      'The export has no passwords.csv: it was made without “Include passwords”',
    );
  });
});

describe('itGluePlan, rows an export gets wrong', () => {
  it('keeps what it can of rows with no id, no organization, or a malformed cell, and says what it left out', async () => {
    const archive = await zipFixture([
      { name: 'export/organizations.csv', data: 'id,name\n101,Acme\n,Loose Org\n102,\n' },
      {
        name: 'export/locations.csv',
        data: 'organization,name,city\nAcme,Annex,Shelbyville\nNobody,Lost,\nAcme,,\n',
      },
      {
        name: 'export/contacts.csv',
        data: [
          'organization,name,location,primary_email,primary_phone,additional_contact_items',
          'Acme,Pat Lee,Annex,,,"[{""email"":""pat@acme.example"",""phone"":""555-0001""},7]"',
          'Acme,Kim,Nowhere,not-an-email,,',
          'Acme,Lou,,,,"[broken"',
          'Nobody,Ghost,,,,',
          'Acme,,,,,',
        ].join('\n'),
      },
      {
        name: 'export/configurations.csv',
        data: 'organization,name,hostname,location,notes\nAcme,,edge-fw,,Spare unit\nNobody,X,,,\n',
      },
      {
        name: 'export/passwords.csv',
        data: [
          'organization,name,username,password,resource_type,resource_id',
          'Acme,Edge admin,admin,pw,Configuration,9999',
          'Nobody,Lost login,u,p,,',
          'Acme,,,,,',
        ].join('\n'),
      },
      {
        name: 'export/ssl_certificates.csv',
        data: 'organization,common_name,valid_until\nAcme,vpn.acme.example,1/31/2027\n,orphan.example,\nAcme,,\n',
      },
      {
        name: 'export/Service Contracts.csv',
        data: 'id,organization,Provider,Ends\n801,Acme,Printer Co,\n802,Nobody,X,\n803,Acme,,\n',
      },
      { name: 'export/Documents/Acme/DOC-101-901/page.htm', data: '<p>Plain</p>' },
      { name: 'export/Documents/Acme/DOC-999-902 Orphan/index.html', data: '<p>Lost</p>' },
      { name: 'export/Documents/readme.txt', data: 'not a document' },
      { name: 'export/attachments/configurations/12345/manual.pdf', data: '%PDF-1.4' },
      { name: 'export/attachments/configurations/loose.pdf', data: '%PDF-1.4' },
      { name: 'export/attachments/service contracts/801/scan.pdf', data: '%PDF-1.4' },
    ]);
    const result = await itGluePlan(await openZip(bytesSource(archive)), OPTIONS);
    const acme = 'itglue:organization:101';
    expect(result.rows.filter((row) => row.kind === 'client').map((row) => row.name)).toEqual([
      'Acme',
      'Loose Org',
    ]);
    const annex = result.rows.find((row) => row.kind === 'property' && row.name === 'Annex');
    expect(annex).toMatchObject({ parent: acme, city: 'Shelbyville' });
    expect(
      result.rows
        .filter((row) => row.kind === 'contact')
        .map((row) => [row.name, row.parent, row.email, row.phone]),
    ).toEqual([
      ['Pat Lee', annex?.ref, 'pat@acme.example', '555-0001'],
      ['Kim', acme, '', ''],
      ['Lou', acme, '', ''],
    ]);
    expect(result.rows).toContainEqual({
      kind: 'note',
      parent: acme,
      text: 'Kim: email: not-an-email',
    });
    expect(result.rows).toContainEqual(
      expect.objectContaining({
        kind: 'item',
        ref: '',
        name: 'edge-fw',
        parent: `${acme}:unplaced`,
      }),
    );
    expect(result.rows).toContainEqual({
      kind: 'note',
      parent: `${acme}:unplaced`,
      text: 'Notes: Spare unit',
    });
    expect(
      result.rows.filter((row) => row.kind === 'vault').map((row) => [row.label, row.link]),
    ).toEqual([['Edge admin', '']]);
    expect(
      result.rows
        .filter((row) => row.kind === 'record')
        .map((row) => [row.recordKind, row.name, row.expiresOn]),
    ).toEqual([
      ['ssl_certificate', 'vpn.acme.example', '2027-01-31'],
      ['contract', 'Printer Co', ''],
      ['contract', 'service contracts', ''],
    ]);
    expect(result.rows).toContainEqual(
      expect.objectContaining({ kind: 'article', title: 'Untitled document', parent: acme }),
    );
    expect(result.files.map((file) => [file.name, file.parent])).toEqual([['scan.pdf', acme]]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        'The location "Lost" names no organization in the export, so it was left out',
        'The location "" names no organization in the export, so it was left out',
        'The password "Lost login" names no organization in the export, so it was left out',
        'Password row 4 (Row 4): It has no name, address, or username to call it by',
        'The document "Orphan" names no organization in the export, so it was left out',
        'The file export/attachments/configurations/12345/manual.pdf belongs to a record the plan does not hold, so it was left out',
      ]),
    );
  });
});

describe('exportDate', () => {
  it('reads the date forms an export writes, and nothing else', () => {
    expect(exportDate('2029-02-01T00:00:00.000Z')).toBe('2029-02-01');
    expect(exportDate('3/1/2026')).toBe('2026-03-01');
    expect(exportDate('next March')).toBe('');
  });
});
