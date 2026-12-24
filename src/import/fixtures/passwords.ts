// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { zipFixture } from '../../../shared/zip-fixture.ts';

// Password exports in the shapes each tool writes, from the vendors'
// descriptions and the importers that read real files. Every name, address,
// username, password, and seed is invented; the seeds are the RFC 6238 test
// secret and its kin, never one in use.

const SEED = 'JBSWY3DPEHPK3PXP';

export const ONEPASSWORD_CSV = [
  'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes',
  `Spectrum business portal,https://business.spectrum.example,ops@acme.example,Correct-Horse-1,otpauth://totp/Spectrum:ops?secret=${SEED}&issuer=Spectrum,false,false,ISP,Account 8841`,
  'Core switch admin,https://10.1.0.2,admin,"Pass, with comma ""and quotes""",,false,false,Network,"Two lines\nof notes"',
  'Bank login,https://bank.example,me,x,otpauth://totp/Bank?secret=ABC&digits=8&period=60,false,true,,',
].join('\n');

export const BITWARDEN_JSON = JSON.stringify({
  encrypted: false,
  folders: [{ id: 'f1', name: 'Clients/Acme Dental' }],
  items: [
    {
      id: 'i1',
      organizationId: null,
      folderId: 'f1',
      type: 1,
      reprompt: 0,
      name: 'Microsoft 365 admin',
      notes: 'Global admin for acme-dental.example',
      favorite: false,
      fields: [
        { name: 'Tenant ID', value: '00000000-1111-2222-3333-444444444444', type: 0 },
        { name: 'Break-glass PIN', value: '4821', type: 1 },
      ],
      login: {
        uris: [{ uri: 'https://admin.microsoft.example', match: null }],
        username: 'admin@acme-dental.example',
        password: 'Tr0ub4dor&3',
        totp: SEED,
      },
      collectionIds: null,
    },
    {
      id: 'i2',
      folderId: null,
      type: 2,
      name: 'Alarm panel notes',
      notes: 'Installer code is with the office manager',
      secureNote: { type: 0 },
    },
    {
      id: 'i3',
      folderId: null,
      type: 3,
      name: 'Company card',
      card: { cardholderName: 'A Person', number: '4111111111111111' },
    },
  ],
});

export const BITWARDEN_ENCRYPTED_JSON = JSON.stringify({
  encrypted: true,
  passwordProtected: true,
  salt: 'c2FsdA==',
  kdfType: 0,
  kdfIterations: 600_000,
  encKeyValidation_DO_NOT_EDIT: '2.aGVsbG8=|d29ybGQ=|bWFj',
  data: '2.aGVsbG8=|d29ybGQ=|bWFj',
});

export const BITWARDEN_CSV = [
  'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
  `Network,1,login,UniFi controller,,"Site: default\nOwner: Nora",0,"https://unifi.example,https://10.1.0.5",admin,Ubnt-Admin-7,${SEED}`,
  ',,note,Gate code,Gate code is 1234#,,0,,,,',
  ',,card,Fuel card,,,0,,,,',
].join('\r\n');

export const KEEPER_JSON = JSON.stringify({
  shared_folders: [{ path: 'Acme Dental', manage_users: true, manage_records: true }],
  records: [
    {
      title: 'Registrar',
      $type: 'login',
      login: 'acme-dental',
      password: 'Registrar-Pass-9',
      login_url: 'https://registrar.example',
      notes: 'Auto-renew is on',
      custom_fields: {
        '$oneTimeCode::1': `otpauth://totp/Registrar?secret=${SEED}`,
        '$text:Account number:1': 'R-55120',
      },
      folders: [{ shared_folder: 'Acme Dental', folder: String.raw`Domains\Primary` }],
    },
    { title: 'Office card', $type: 'bankCard', custom_fields: {} },
  ],
});

export const KEEPER_CSV = [
  `Network,NVR admin,admin,Nvr-Pass-3,https://10.1.0.9,Recorder in the comms room,Acme Dental#edit,TFC:Keeper,otpauth://totp/NVR?secret=${SEED},$type,login,Serial,NVR-0091`,
  'Network,Too short,a,b',
].join('\n');

export const LASTPASS_CSV = [
  'url,username,password,totp,extra,name,grouping,fav',
  String.raw`https://camera-cloud.example,cams@acme.example,Cam-Cloud-4,${SEED},Verkada org,Camera cloud,Acme\Cameras,0`,
  'http://sn,,,,"NoteType:Wi-Fi Password\nSSID:Acme-Staff\nPassword:wifi-pass",Staff Wi-Fi,(none),0',
].join('\n');

export const PASSPORTAL_CSV = [
  'Passportal ID,Client Name,Credential,Username,Password,Description,Expires (Yes/No),Notes,URL,Folder (Optional),TOTP Secret',
  `,Acme Dental,DNS,dns-admin,Dns-Pass-2,DNS hosting,No,Zone acme-dental.example,https://dns.example,Network//DNS,${SEED}`,
  ',Bright Clinic,Router,admin,Router-Pass-5,Edge router,No,,https://192.0.2.1,,',
].join('\n');

export const PASSPORTAL_CSV_NO_HEADER = [
  ',Acme Dental,Website,webadmin,Web-Pass-8,Website CMS,No,,https://acme-dental.example/admin,,',
].join('\n');

export const ITGLUE_PASSWORDS_CSV = [
  'id,organization,name,password_category,resource_type,resource_id,username,password,one_time_password,archived,url,notes,otp_secret,shareable',
  `5001,Acme Dental,Core switch admin,Network Device,Configuration,1001,admin,Cisco-Pass-1,,No,https://10.1.0.2,Console on port 1,${SEED},No`,
  '5002,Acme Dental,Domain registrar,Domain Registrar,,,acme-dental,Reg-Pass-2,,No,https://registrar.example,,,No',
  '5003,Bright Clinic,ISP portal,ISP,,,bright,Isp-Pass-3,,Yes,https://isp.example,,,No',
].join('\n');

export const HUDU_PASSWORDS_CSV = [
  'id,name,username,password,otp_secret,url,description,password_type,password_folder_name,company_name,passwordable_type,passwordable_id',
  `7001,Firewall admin,admin,Fw-Pass-1,${SEED},https://192.0.2.1,Out-of-band on port 8443,Network,Network,Acme Dental,Asset,8101`,
  '7002,Registrar,acme,Reg-Pass-7,,https://registrar.example,,Domain,,Acme Dental,,',
].join('\n');

export const HUDU_PASSWORDS_JSON = JSON.stringify({
  asset_passwords: [
    {
      id: 7101,
      name: 'Backup NAS',
      username: 'backup',
      password: 'Nas-Pass-6',
      otp_secret: '',
      url: 'https://192.0.2.20',
      description: '',
      password_type: 'Server',
      password_folder_name: '',
      company_name: 'Bright Clinic',
      passwordable_type: 'Asset',
      passwordable_id: 8201,
    },
  ],
});

export const GENERIC_PASSWORDS_CSV = [
  'Account,Login,Secret,Site,Comments',
  'Printer portal,printadmin,Print-Pass-1,https://printers.example,Toner orders',
  ',,,,A comment with nothing to name it by',
].join('\n');

/** The JSON a 1PUX archive holds in `export.data`. */
export const ONEPASSWORD_EXPORT_DATA = JSON.stringify({
  accounts: [
    {
      attrs: { accountName: 'Acme IT', name: 'A Technician', email: 'tech@acme.example' },
      vaults: [
        {
          attrs: { uuid: 'v1', name: 'Acme Dental', type: 'U' },
          items: [
            {
              uuid: 'a1',
              favIndex: 0,
              createdAt: 1_730_000_000,
              updatedAt: 1_730_000_000,
              state: 'active',
              categoryUuid: '001',
              overview: {
                title: 'Firewall admin',
                url: 'https://192.0.2.1',
                urls: [{ label: '', url: 'https://192.0.2.1' }],
                tags: ['Network'],
              },
              details: {
                loginFields: [
                  {
                    value: 'admin',
                    id: 'u',
                    name: 'username',
                    fieldType: 'T',
                    designation: 'username',
                  },
                  {
                    value: 'Fortinet-Pass-5',
                    id: 'p',
                    name: 'password',
                    fieldType: 'P',
                    designation: 'password',
                  },
                ],
                notesPlain: 'Change window: Sunday',
                sections: [
                  {
                    title: '',
                    name: 'add more',
                    fields: [
                      {
                        title: 'one-time password',
                        id: 'TOTP_1',
                        value: { totp: `otpauth://totp/Fw?secret=${SEED}` },
                      },
                      { title: 'Serial', id: 's', value: { string: 'FGT60F-0001' } },
                    ],
                  },
                ],
              },
            },
            {
              item: {
                uuid: 'a2',
                state: 'active',
                categoryUuid: '110',
                overview: { title: 'File server', tags: [] },
                details: {
                  loginFields: [],
                  sections: [
                    {
                      title: 'Admin console',
                      fields: [
                        { title: 'username', value: { string: 'Administrator' } },
                        { title: 'password', value: { concealed: 'Server-Pass-2' } },
                        { title: 'admin console URL', value: { url: 'https://10.1.0.10:8443' } },
                      ],
                    },
                  ],
                },
              },
            },
            {
              uuid: 'a3',
              state: 'active',
              categoryUuid: '002',
              overview: { title: 'Visa' },
              details: {},
            },
            {
              uuid: 'a4',
              state: 'trashed',
              categoryUuid: '001',
              overview: { title: 'Old login' },
              details: {},
            },
          ],
        },
      ],
    },
  ],
});

/** A 1PUX archive: its attributes, its data, and a file folder, deflated as 1Password writes it. */
export async function onePassword1pux(): Promise<Uint8Array> {
  return await zipFixture([
    {
      name: 'export.attributes',
      data: JSON.stringify({
        version: 3,
        description: '1Password Unencrypted Export',
        createdAt: 1_730_000_000,
      }),
    },
    { name: 'export.data', data: ONEPASSWORD_EXPORT_DATA },
    { name: 'files/a1___readme.txt', data: 'an attachment' },
  ]);
}
