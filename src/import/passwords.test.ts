// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { zipFixture } from '../../shared/zip-fixture.ts';
import { bytesSource } from '../../shared/zip.ts';
import { csvTable } from './csv.ts';
import {
  BITWARDEN_CSV,
  BITWARDEN_ENCRYPTED_JSON,
  BITWARDEN_JSON,
  GENERIC_PASSWORDS_CSV,
  HUDU_PASSWORDS_CSV,
  HUDU_PASSWORDS_JSON,
  ITGLUE_PASSWORDS_CSV,
  KEEPER_CSV,
  KEEPER_JSON,
  LASTPASS_CSV,
  ONEPASSWORD_CSV,
  onePassword1pux,
  PASSPORTAL_CSV,
  PASSPORTAL_CSV_NO_HEADER,
} from './fixtures/passwords.ts';
import { passwordPlan } from './migration.ts';
import {
  categoryOf,
  passwordMapping,
  passwordSourceInfo,
  type PasswordEntry,
  readMappedPasswords,
  readOneTimeCode,
  readPasswordFile,
} from './passwords.ts';
import type { PasswordSource } from '../../shared/schemas/import-batch.ts';

// Every password export V2 reads, from the synthetic fixtures: each login's
// label, username, password, seed, address, notes, folder, client, and link
// come out of its format's own fields; a login the vault cannot hold (a card,
// an identity, a trashed item) is left out with the reason; an encrypted
// export is refused in words; and a one-time code the vault would get wrong
// keeps its address in the sealed notes.

const SEED = 'JBSWY3DPEHPK3PXP';
const encoder = new TextEncoder();

async function read(source: Exclude<PasswordSource, 'generic-passwords'>, text: string) {
  return await readPasswordFile(source, bytesSource(encoder.encode(text)));
}

/** The facts a test compares, without the warnings and the category. */
function facts(entry: PasswordEntry | undefined) {
  if (entry === undefined) {
    throw new Error('no entry');
  }
  const { label, username, password, totpSeed, folder, client, link } = entry;
  return { label, username, password, totpSeed, folder, client, link };
}

describe('readOneTimeCode', () => {
  it('reads an otpauth address and a bare secret as a seed, and keeps what the vault cannot generate in the notes', () => {
    expect(readOneTimeCode(`otpauth://totp/A:b?secret=${SEED.toLowerCase()}&issuer=A`).seed).toBe(
      SEED,
    );
    expect(readOneTimeCode('jbsw y3dp ehpk 3pxp').seed).toBe(SEED);
    const eight = readOneTimeCode(`otpauth://totp/Bank?secret=${SEED}&digits=8&period=60`);
    expect(eight).toEqual({
      seed: '',
      note: `One-time code: otpauth://totp/Bank?secret=${SEED}&digits=8&period=60`,
      warning:
        'Its one-time code is 8 digits every 60 s by SHA1, which the vault does not generate; the address is kept in the notes',
    });
    expect(readOneTimeCode('steam://ABCDE').seed).toBe('');
    expect(readOneTimeCode('otpauth://%%%').warning).toMatch(/not a readable address/u);
    expect(readOneTimeCode('')).toEqual({ seed: '', note: '', warning: '' });
  });

  it('guesses a category from the words a login carries, or none', () => {
    expect(categoryOf('Microsoft 365 admin')).toBe('m365');
    expect(categoryOf('', 'https://dns.cloudflare.example')).toBe('dns');
    expect(categoryOf('Domain Registrar')).toBe('registrar');
    expect(categoryOf('Camera cloud')).toBe('camera_cloud');
    expect(categoryOf('Printer portal')).toBe('other');
  });
});

describe('readPasswordFile', () => {
  it('reads a 1PUX archive: logins, servers by their sections, and leaves out a card and the trash', async () => {
    const file = await readPasswordFile('1password-1pux', bytesSource(await onePassword1pux()));
    expect(file.entries.map((entry) => facts(entry))).toEqual([
      {
        label: 'Firewall admin',
        username: 'admin',
        password: 'Fortinet-Pass-5',
        totpSeed: SEED,
        folder: 'Acme Dental/Network',
        client: '',
        link: '',
      },
      {
        label: 'File server',
        username: 'Administrator',
        password: 'Server-Pass-2',
        totpSeed: '',
        folder: 'Acme Dental',
        client: '',
        link: '',
      },
    ]);
    expect(file.entries[0]?.notes).toBe(
      'URL: https://192.0.2.1\nChange window: Sunday\nSerial: FGT60F-0001',
    );
    expect(file.entries[1]?.notes).toBe('admin console URL: https://10.1.0.10:8443');
    expect(file.skipped).toEqual([
      { row: 3, label: 'Visa', reason: 'A 1Password credit card is not a login' },
      { row: 4, label: 'Old login', reason: 'It is in the 1Password trash' },
    ]);
  });

  it('refuses a 1PUX that is not one, in words', async () => {
    await expect(
      readPasswordFile('1password-1pux', bytesSource(encoder.encode('Title,Url\n'))),
    ).rejects.toThrow(/not a 1PUX export/u);
    const noData = await zipFixture([{ name: 'export.attributes', data: '{}' }]);
    await expect(readPasswordFile('1password-1pux', bytesSource(noData))).rejects.toThrow(
      /no export.data/u,
    );
  });

  it('reads a 1Password CSV, quoted commas and line breaks included', async () => {
    const file = await read('1password-csv', ONEPASSWORD_CSV);
    expect(file.entries.map((entry) => facts(entry))).toEqual([
      {
        label: 'Spectrum business portal',
        username: 'ops@acme.example',
        password: 'Correct-Horse-1',
        totpSeed: SEED,
        folder: 'ISP',
        client: '',
        link: '',
      },
      {
        label: 'Core switch admin',
        username: 'admin',
        password: 'Pass, with comma "and quotes"',
        totpSeed: '',
        folder: 'Network',
        client: '',
        link: '',
      },
      {
        label: 'Bank login',
        username: 'me',
        password: 'x',
        totpSeed: '',
        folder: '',
        client: '',
        link: '',
      },
    ]);
    expect(file.entries[0]?.category).toBe('isp');
    expect(file.entries[1]?.notes).toBe('URL: https://10.1.0.2\nTwo lines\nof notes');
    expect(file.entries[2]?.warnings[0]).toMatch(/8 digits every 60 s/u);
  });

  it('reads a Bitwarden JSON with its folders and fields, leaves out a card, and refuses an encrypted one', async () => {
    const file = await read('bitwarden-json', BITWARDEN_JSON);
    expect(
      file.entries.map((entry) => [entry.label, entry.password, entry.folder, entry.category]),
    ).toEqual([
      ['Microsoft 365 admin', 'Tr0ub4dor&3', 'Clients/Acme Dental', 'm365'],
      ['Alarm panel notes', '', '', 'other'],
    ]);
    expect(file.entries[0]?.notes).toContain('Break-glass PIN: 4821');
    expect(file.skipped).toEqual([
      { row: 3, label: 'Company card', reason: 'A Bitwarden card is not a login' },
    ]);
    await expect(read('bitwarden-json', BITWARDEN_ENCRYPTED_JSON)).rejects.toThrow(
      /protected by a password/u,
    );
    await expect(read('bitwarden-json', '{"encrypted": true}')).rejects.toThrow(
      /encrypted to the account/u,
    );
    await expect(read('bitwarden-json', 'not json')).rejects.toThrow(/not valid JSON/u);
  });

  it('reads a Bitwarden CSV: the first address, its fields, a note, and leaves out a card', async () => {
    const file = await read('bitwarden-csv', BITWARDEN_CSV);
    expect(file.entries.map((entry) => facts(entry))).toEqual([
      {
        label: 'UniFi controller',
        username: 'admin',
        password: 'Ubnt-Admin-7',
        totpSeed: SEED,
        folder: 'Network',
        client: '',
        link: '',
      },
      {
        label: 'Gate code',
        username: '',
        password: '',
        totpSeed: '',
        folder: '',
        client: '',
        link: '',
      },
    ]);
    expect(file.entries[0]?.notes).toBe('URL: https://unifi.example\nSite: default\nOwner: Nora');
    expect(file.skipped[0]?.reason).toBe('A Bitwarden card is not a login');
  });

  it('reads a Keeper JSON and a headerless Keeper CSV, with their folders and codes', async () => {
    const json = await read('keeper-json', KEEPER_JSON);
    expect(facts(json.entries[0])).toEqual({
      label: 'Registrar',
      username: 'acme-dental',
      password: 'Registrar-Pass-9',
      totpSeed: SEED,
      folder: 'Acme Dental/Domains/Primary',
      client: '',
      link: '',
    });
    expect(json.entries[0]?.notes).toContain('Account number: R-55120');
    expect(json.skipped[0]?.reason).toBe('A Keeper bankcard record is not a login');
    const csv = await read('keeper-csv', KEEPER_CSV);
    expect(facts(csv.entries[0])).toEqual({
      label: 'NVR admin',
      username: 'admin',
      password: 'Nvr-Pass-3',
      totpSeed: SEED,
      folder: 'Acme Dental/Network',
      client: '',
      link: '',
    });
    expect(csv.entries[0]?.notes).toContain('Serial: NVR-0091');
    expect(csv.skipped[0]?.reason).toBe('The row has fewer columns than a Keeper export writes');
  });

  it('reads a LastPass CSV, a secure note as a note without a password', async () => {
    const file = await read('lastpass-csv', LASTPASS_CSV);
    expect(
      file.entries.map((entry) => [entry.label, entry.password, entry.folder, entry.category]),
    ).toEqual([
      ['Camera cloud', 'Cam-Cloud-4', 'Acme/Cameras', 'camera_cloud'],
      ['Staff Wi-Fi', '', '', 'other'],
    ]);
    expect(file.entries[1]?.notes).toContain('SSID:Acme-Staff');
    expect(file.entries[1]?.url).toBe('');
  });

  it('reads Passportal with its header, and without one by its column order', async () => {
    const file = await read('passportal-csv', PASSPORTAL_CSV);
    expect(
      file.entries.map((entry) => [entry.label, entry.client, entry.folder, entry.totpSeed]),
    ).toEqual([
      ['DNS hosting', 'Acme Dental', 'Network/DNS', SEED],
      ['Edge router', 'Bright Clinic', '', ''],
    ]);
    expect(file.entries[0]?.category).toBe('dns');
    const bare = await read('passportal-csv', PASSPORTAL_CSV_NO_HEADER);
    expect(facts(bare.entries[0])).toMatchObject({
      label: 'Website CMS',
      client: 'Acme Dental',
      password: 'Web-Pass-8',
    });
  });

  it('reads IT Glue and Hudu password exports with the client and the record each belongs to', async () => {
    const itglue = await read('itglue-passwords', ITGLUE_PASSWORDS_CSV);
    expect(
      itglue.entries.map((entry) => [entry.label, entry.client, entry.link, entry.category]),
    ).toEqual([
      ['Core switch admin', 'Acme Dental', 'itglue:configuration:1001', 'other'],
      ['Domain registrar', 'Acme Dental', '', 'registrar'],
      ['ISP portal', 'Bright Clinic', '', 'isp'],
    ]);
    expect(itglue.entries[2]?.notes).toContain('Archived in IT Glue: Yes');
    const csv = await read('hudu-passwords', HUDU_PASSWORDS_CSV);
    expect(
      csv.entries.map((entry) => [entry.label, entry.client, entry.link, entry.totpSeed]),
    ).toEqual([
      ['Firewall admin', 'Acme Dental', 'hudu:asset:8101', SEED],
      ['Registrar', 'Acme Dental', '', ''],
    ]);
    const json = await read('hudu-passwords', HUDU_PASSWORDS_JSON);
    expect(json.entries.map((entry) => [entry.label, entry.client, entry.link])).toEqual([
      ['Backup NAS', 'Bright Clinic', 'hudu:asset:8201'],
    ]);
  });

  it('reads a file in an older Windows encoding without replacement characters', async () => {
    const latin1 = new Uint8Array([
      ...encoder.encode('url,username,password,totp,extra,name,grouping,fav\n,,secret,,'),
      0xe9,
      ...encoder.encode(',Caf'),
      0xe9,
      ...encoder.encode(',,0\n'),
    ]);
    const file = await readPasswordFile('lastpass-csv', bytesSource(latin1));
    expect(file.entries[0]?.label).toBe('Café');
    expect(file.entries[0]?.notes).toBe('é');
  });

  it('skips a login it cannot name, one whose password is too long, and cuts notes past the limit', async () => {
    const file = await read(
      'lastpass-csv',
      [
        'url,username,password,totp,extra,name,grouping,fav',
        `,,${'p'.repeat(1001)},,,Too long,,0`,
        ',,pw,,,,,0',
        `,,ok,,${'n'.repeat(2100)},Long notes,,0`,
      ].join('\n'),
    );
    expect(file.skipped.map((skip) => skip.reason)).toEqual([
      'Its password is longer than 1000 characters',
      'It has no name, address, or username to call it by',
    ]);
    expect(file.entries[0]?.notes).toHaveLength(2000);
    expect(file.entries[0]?.warnings).toEqual([
      'Its notes was longer than 2000 characters and was cut',
    ]);
  });
});

describe('password exports in their less common shapes', () => {
  it('names a source, and refuses one it does not know', () => {
    expect(passwordSourceInfo('keeper-csv').label).toMatch(/Keeper/u);
    expect(() => passwordSourceInfo('nope' as PasswordSource)).toThrow(/Unknown password source/u);
  });

  it('keeps an otpauth address whose secret is not base32, and one with no secret, in the notes', () => {
    expect(readOneTimeCode('otpauth://totp/x?secret=0189').warning).toMatch(
      /not a readable address/u,
    );
    expect(readOneTimeCode('otpauth://totp/x?issuer=A').seed).toBe('');
    expect(readOneTimeCode(`otpauth://totp/x?secret=${SEED}&algorithm=sha256`).warning).toMatch(
      /6 digits every 30 s by SHA256/u,
    );
    expect(readOneTimeCode('not a secret!')).toEqual({
      seed: '',
      note: 'One-time code: not a secret!',
      warning: 'Its one-time code is not a base32 secret; kept in the notes',
    });
  });

  it('names a login by its address or username when it has no name, and cuts a long name and username', () => {
    const file = readMappedPasswords(
      {
        headers: ['Name', 'URL', 'User', 'Pass'],
        rows: [
          ['', 'https://portal.example', 'ops', 'a'],
          ['', '', 'ops-only', 'b'],
          ['N'.repeat(300), '', 'u'.repeat(600), 'c'],
        ],
      },
      ['label', 'url', 'username', 'password'],
    );
    expect(file.entries.map((entry) => entry.label.slice(0, 22))).toEqual([
      'https://portal.example',
      'ops-only',
      'N'.repeat(22),
    ]);
    expect(file.entries[2]?.warnings).toEqual([
      expect.stringMatching(/^Its name was longer than/u),
      expect.stringMatching(/^Its username was longer than/u),
    ]);
  });

  it('takes the first filled column when two map to one field, and reads a short row as blanks', () => {
    const file = readMappedPasswords(
      {
        headers: ['Name', 'Title', 'Pass', 'Folder'],
        rows: [
          ['', 'Router', 'x'],
          ['NAS', 'Ignored'],
        ],
      },
      ['label', 'label', 'password', 'folder'],
    );
    expect(file.entries.map((entry) => [entry.label, entry.password, entry.folder])).toEqual([
      ['Router', 'x', ''],
      ['NAS', '', ''],
    ]);
  });

  it('reads Bitwarden JSON folders from collections, untitled fields, and refuses what is not an export', async () => {
    const file = await read(
      'bitwarden-json',
      JSON.stringify({
        encrypted: false,
        collections: [{ id: 'c1', name: 'Shared/Acme' }],
        items: [
          {
            type: 1,
            name: 'Switch',
            collectionIds: ['c1'],
            login: { username: 'admin', password: 'pw', uris: [] },
            fields: [{ value: 'loose value' }],
          },
          { type: 4, name: 'Me' },
          { type: 9, name: 'Odd' },
          'not an item',
        ],
      }),
    );
    expect(file.entries.map((entry) => [entry.folder, entry.url, entry.notes])).toEqual([
      ['Shared/Acme', '', 'Field: loose value'],
    ]);
    expect(file.skipped.map((skip) => skip.reason)).toEqual([
      'A Bitwarden identity is not a login',
      'A Bitwarden item of this type is not a login',
    ]);
    await expect(read('bitwarden-json', '[1, 2]')).rejects.toThrow(/not a Bitwarden export/u);
    await expect(read('bitwarden-json', '{"folders": []}')).rejects.toThrow(/holds no items/u);
  });

  it('reads a Bitwarden CSV row with no address and skips an identity', async () => {
    const file = await read(
      'bitwarden-csv',
      [
        'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
        ',,login,Plain,,no separator here,0,,u,p,',
        ',,identity,Me,,,0,,,,',
      ].join('\n'),
    );
    expect(file.entries[0]?.url).toBe('');
    expect(file.entries[0]?.notes).toBe('Field: no separator here');
    expect(file.skipped[0]?.reason).toBe('A Bitwarden identity is not a login');
  });

  it('reads a LastPass row grouped under (none) as no folder', async () => {
    const file = await read(
      'lastpass-csv',
      'url,username,password,totp,extra,name,grouping,fav\nhttps://a.example,u,p,,,A,(none),0\n',
    );
    expect(file.entries[0]?.folder).toBe('');
  });

  it('reads a Keeper JSON list of records with every kind of custom field, and refuses an empty one', async () => {
    const file = await read(
      'keeper-json',
      JSON.stringify([
        {
          title: 'Firewall',
          login: 'admin',
          password: 'pw',
          custom_fields: {
            '$oneTimeCode::1': `otpauth://totp/F?secret=${SEED}`,
            '$text:Rack:1': 'R1',
            '$host::1': { hostName: '10.0.0.1', port: 443 },
            '$phone:Desk:1': ['555', '', 0],
            '$checkbox:Flag:1': true,
          },
          folders: [{ shared_folder: 'Acme', folder: String.raw`Net\Edge` }],
        },
        { $type: 'passport', title: 'Travel' },
      ]),
    );
    expect(facts(file.entries[0])).toMatchObject({ totpSeed: SEED, folder: 'Acme/Net/Edge' });
    expect(file.entries[0]?.notes).toBe('Rack: R1\nhost: 10.0.0.1 443\nDesk: 555, 0');
    expect(file.skipped[0]?.reason).toBe('A Keeper passport record is not a login');
    await expect(read('keeper-json', '{"records": []}')).rejects.toThrow(/holds no records/u);
    await expect(read('keeper-json', '"text"')).rejects.toThrow(/holds no records/u);
  });

  it('reads a Keeper CSV with a header row, its code and type pairs, and a shared folder’s marks', async () => {
    const file = await read(
      'keeper-csv',
      [
        'Folder,Title,Login,Password,Website,Notes,Shared Folder',
        `Net,Router,admin,pw,https://r.example,,Acme#edit,TFC:Keeper,${SEED},$record_uid,abc,$text:Rack:1,R2`,
        'Cards,Visa,,,,,,$type,bankCard',
      ].join('\n'),
    );
    expect(facts(file.entries[0])).toMatchObject({ totpSeed: SEED, folder: 'Acme/Net' });
    expect(file.entries[0]?.notes).toBe('URL: https://r.example\nRack: R2');
    expect(file.skipped).toEqual([
      { row: 3, label: 'Visa', reason: 'A Keeper bankcard record is not a login' },
    ]);
  });

  it('reads Passportal headers with notes in brackets and a short headerless row', async () => {
    const file = await read(
      'passportal-csv',
      [
        'Credential,Username,Password (required),Description,Folder',
        'Router,admin,pw,Edge router,Net//Edge',
      ].join('\n'),
    );
    expect(file.entries.map((entry) => [entry.label, entry.password, entry.folder])).toEqual([
      ['Edge router', 'pw', 'Net/Edge'],
    ]);
    const bare = await read('passportal-csv', '1,Router,admin,pw\n');
    expect(facts(bare.entries[0])).toMatchObject({
      label: 'Router',
      username: 'admin',
      client: '',
    });
  });

  it('reads Hudu JSON under passwords or data, with numbers and nested values as text, and refuses an empty one', async () => {
    const wrapped = await read(
      'hudu-passwords',
      JSON.stringify({
        passwords: [
          {
            name: 'Switch',
            password: 'pw',
            passwordable_type: 'Asset',
            passwordable_id: 77,
            company_name: 'Acme',
            password_folder_name: { name: 'Net' },
          },
        ],
      }),
    );
    expect(wrapped.entries.map((entry) => [entry.link, entry.client, entry.folder])).toEqual([
      ['hudu:asset:77', 'Acme', 'Net'],
    ]);
    const data = await read(
      'hudu-passwords',
      JSON.stringify({ data: [{ name: 'NAS', password: 'x' }] }),
    );
    expect(data.entries[0]?.label).toBe('NAS');
    await expect(read('hudu-passwords', '{"asset_passwords": []}')).rejects.toThrow(
      /holds no asset_passwords/u,
    );
    await expect(read('hudu-passwords', '[]')).rejects.toThrow(/holds no asset_passwords/u);
  });

  it('reads a 1PUX whose items are wrapped, archived, or carry their login in sections', async () => {
    const data = JSON.stringify({
      accounts: [
        {
          vaults: [
            {
              attrs: { name: 'Shared' },
              items: [
                {
                  item: {
                    categoryUuid: '001',
                    state: 'archived',
                    overview: {
                      title: 'Portal',
                      urls: [{ url: 'https://p.example' }],
                      tags: ['Web'],
                    },
                    details: {
                      password: 'from-details',
                      sections: [
                        {
                          fields: [
                            { title: 'username', value: { string: 'sec-user' } },
                            {
                              title: 'Contact',
                              value: { email: { email_address: 'it@acme.example' } },
                            },
                            { title: '', value: { string: 'untitled' } },
                            { title: 'Empty', value: { string: '' } },
                            { title: 'Odd', value: 'not an object' },
                          ],
                        },
                      ],
                    },
                  },
                },
                { categoryUuid: '001', trashed: true, overview: { title: 'Gone' } },
                {
                  categoryUuid: '109',
                  overview: { title: 'Wi-Fi', tags: [3] },
                  details: {
                    sections: [
                      { fields: [{ title: 'password', value: { concealed: 'wifi-pw' } }] },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    const file = await readPasswordFile(
      '1password-1pux',
      bytesSource(await zipFixture([{ name: 'export.data', data }])),
    );
    expect(file.entries.map((entry) => facts(entry))).toEqual([
      {
        label: 'Portal',
        username: 'sec-user',
        password: 'from-details',
        totpSeed: '',
        folder: 'Shared/Web',
        client: '',
        link: '',
      },
      {
        label: 'Wi-Fi',
        username: '',
        password: 'wifi-pw',
        totpSeed: '',
        folder: 'Shared',
        client: '',
        link: '',
      },
    ]);
    expect(file.entries[0]?.notes).toBe(
      'URL: https://p.example\nArchived in 1Password: Yes\nContact: it@acme.example\nField: untitled',
    );
    expect(file.skipped).toEqual([
      { row: 2, label: 'Gone', reason: 'It is in the 1Password trash' },
    ]);
    const empty = await zipFixture([{ name: 'export.data', data: '{"accounts": []}' }]);
    await expect(readPasswordFile('1password-1pux', bytesSource(empty))).rejects.toThrow(
      /holds no items/u,
    );
    const notObject = await zipFixture([{ name: 'export.data', data: '[]' }]);
    await expect(readPasswordFile('1password-1pux', bytesSource(notObject))).rejects.toThrow(
      /holds no items/u,
    );
  });
});

describe('a spreadsheet of any shape', () => {
  it('presets the columns by their names, and reads the rows through the mapping', () => {
    const table = csvTable(GENERIC_PASSWORDS_CSV);
    const mapping = passwordMapping(table.headers);
    expect(mapping).toEqual(['label', 'username', 'password', 'url', 'notes']);
    const file = readMappedPasswords(table, mapping);
    expect(facts(file.entries[0])).toMatchObject({
      label: 'Printer portal',
      username: 'printadmin',
      password: 'Print-Pass-1',
    });
    expect(file.skipped).toEqual([
      { row: 3, label: 'Row 3', reason: 'It has no name, address, or username to call it by' },
    ]);
  });
});

describe('passwordPlan', () => {
  it('sends every login to the chosen client, or each to the client the export names', async () => {
    const file = await read('passportal-csv', PASSPORTAL_CSV);
    const into = passwordPlan(file, {
      source: 'passportal-csv',
      fileName: 'p.csv',
      asOf: '2026-11-01',
      byClient: false,
      clientName: 'Acme Dental',
    });
    expect(into.rows.map((row) => [row.kind, row.parent])).toEqual([
      ['vault', ''],
      ['vault', ''],
    ]);
    const wide = passwordPlan(file, {
      source: 'passportal-csv',
      fileName: 'p.csv',
      asOf: '2026-11-01',
      byClient: true,
      clientName: 'Acme Dental',
    });
    expect(
      wide.rows.map((row) => [row.kind, row.parent ?? '', 'name' in row ? row.name : '']),
    ).toEqual([
      ['client', '', 'Acme Dental'],
      ['vault', 'client:acme dental', ''],
      ['client', '', 'Bright Clinic'],
      ['vault', 'client:bright clinic', ''],
    ]);
  });
});
