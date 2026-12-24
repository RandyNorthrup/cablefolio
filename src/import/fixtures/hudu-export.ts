// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { zipFixture } from '../../../shared/zip-fixture.ts';
import { HUDU_PASSWORDS_CSV } from './passwords.ts';

// A Hudu export: the ZIP of CSVs Hudu's Export Data writes — companies, one CSV
// per asset layout, the knowledge base, the passwords — and, beside it, the
// API's JSON for what no CSV of Hudu's carries: racks, IPAM, and monitored
// websites with their expirations. Invented throughout.

export const HUDU_COMPANIES_CSV = [
  'id,name,nickname,company_type,address_line_1,address_line_2,city,state,zip,country_name,phone_number,fax_number,website,id_number,notes',
  '1,Acme Dental,ACME,Customer,12 Market St,Suite 4,Springfield,IL,62701,United States,555-0100,,https://acme-dental.example,C-001,Three chairs',
  '2,Bright Clinic,,Customer,,,,,,,,,,,',
].join('\n');

export const HUDU_PEOPLE_CSV = [
  'id,company_name,name,Title,Email,Phone',
  '9001,Acme Dental,Nora Diaz,Office manager,nora@acme-dental.example,555-0101',
].join('\n');

export const HUDU_DEVICES_CSV = [
  'id,company_name,name,Primary Serial,Primary Manufacturer,Primary Model,IP Address,MAC Address,Firmware,Notes',
  '8101,Acme Dental,Edge firewall,FGT60F002,Fortinet,FortiGate 60F,192.0.2.1,00:11:22:33:55:01,7.4.2,Rack top',
  '8102,Acme Dental,Core switch,FDO2002B,Cisco,C9200L-24P,10.1.0.2,00:11:22:33:55:02,17.9,',
  '8201,Bright Clinic,Backup NAS,NAS-0001,Synology,DS920+,192.0.2.20,,,',
].join('\n');

export const HUDU_LICENSING_CSV = [
  'id,company_name,name,License Key,Seats,Expiration Date',
  '8301,Acme Dental,Office suite,XXXXX-11111,10,2027-06-30',
].join('\n');

export const HUDU_VENDORS_CSV = [
  'id,company_name,name,Account Number,Support Phone',
  '8401,Bright Clinic,Copier vendor,V-778,555-0177',
].join('\n');

export const HUDU_ARTICLES_CSV = [
  'id,name,content,folder_name,company_name',
  '501,ISP outage steps,"<h2>Check the modem</h2><p>Look for <b>DSL</b> light.</p><script>x()</script>",Runbooks,Acme Dental',
  '502,Company handbook,<p>Central KB</p>,,',
].join('\n');

export const HUDU_RACKS_JSON = JSON.stringify({
  rack_storages: [
    { id: 61, name: 'Comms rack', height: 12, company_id: 1, description: 'Back office' },
  ],
  rack_storage_items: [
    { rack_storage_id: 61, start_unit: 10, end_unit: 11, asset_id: 8101, side: 0, status: 1 },
    { rack_storage_id: 61, start_unit: 12, end_unit: 12, asset_id: 8102, side: 0, status: 1 },
    {
      rack_storage_id: 61,
      start_unit: 1,
      end_unit: 2,
      asset_id: null,
      side: 0,
      status: 0,
      reserved_message: 'UPS',
    },
  ],
});

export const HUDU_IPAM_JSON = JSON.stringify({
  vlans: [
    { id: 31, name: 'Staff', vlan_id: 10, company_id: 1, description: 'Wired staff' },
    { id: 32, name: 'Voice', vlan_id: 20, company_id: 1, description: '' },
  ],
  networks: [
    {
      id: 41,
      name: 'Staff LAN',
      address: '10.1.10.0/24',
      vlan_id: 31,
      company_id: 1,
      description: '',
    },
    {
      id: 42,
      name: 'Guest',
      address: '10.1.99.0/24',
      vlan_id: null,
      company_id: 1,
      description: 'Captive portal',
    },
  ],
});

export const HUDU_WEBSITES_JSON = JSON.stringify({
  websites: [
    {
      id: 71,
      name: 'https://acme-dental.example',
      notes: 'Hosted with Example Host',
      company_id: 1,
    },
  ],
  expirations: [
    {
      expiration_type: 'domain',
      expirationable_type: 'Website',
      expirationable_id: 71,
      date: '2027-04-01',
    },
    {
      expiration_type: 'ssl_certificate',
      expirationable_type: 'Website',
      expirationable_id: 71,
      date: '2026-12-15',
    },
  ],
});

/** Hudu's Export Data ZIP. */
export async function huduExport(): Promise<Uint8Array> {
  return await zipFixture([
    { name: 'companies.csv', data: HUDU_COMPANIES_CSV },
    { name: 'people.csv', data: HUDU_PEOPLE_CSV },
    { name: 'network devices.csv', data: HUDU_DEVICES_CSV },
    { name: 'licensing.csv', data: HUDU_LICENSING_CSV },
    { name: 'vendors.csv', data: HUDU_VENDORS_CSV },
    { name: 'knowledge_base_articles.csv', data: HUDU_ARTICLES_CSV },
    { name: 'asset_passwords.csv', data: HUDU_PASSWORDS_CSV },
    {
      name: 'relations.csv',
      data: 'fromable_type,fromable_id,toable_type,toable_id\nAsset,8101,Asset,8102\n',
    },
  ]);
}
