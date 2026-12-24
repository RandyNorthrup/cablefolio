// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type FixtureEntry, zipFixture } from '../../../shared/zip-fixture.ts';
import { ITGLUE_PASSWORDS_CSV } from './passwords.ts';

// An IT Glue account export in the layout IT Glue describes and migration
// scripts read: core CSVs at the top, one CSV per flexible asset type, each
// document's HTML under Documents/<organization>/<folder>/ DOC-<org id>-<doc
// id> <name>/, and attachments under attachments/<kind>/<record id>/. Two
// organizations, invented throughout. The document carries a script and an
// inline handler, which must never reach an article; one configuration names no
// location.

export const ITGLUE_ORGANIZATIONS_CSV = [
  'id,name,organization_type,organization_status,short_name,description,quick_notes,alert',
  '101,Acme Dental,Customer,Active,ACME,Three-chair dental practice,Alarm code is with the office manager,',
  '102,Bright Clinic,Customer,Active,BRIGHT,,,Contract renews in March',
].join('\n');

export const ITGLUE_LOCATIONS_CSV = [
  'id,organization,name,primary,address_1,address_2,city,region,country,postal_code,phone,fax,notes',
  '201,Acme Dental,Main office,Yes,12 Market St,Suite 4,Springfield,IL,United States,62701,555-0100,,Parking at the rear',
  '202,Bright Clinic,Clinic,Yes,9 Elm Rd,,Shelbyville,IL,United States,62565,,,',
].join('\n');

export const ITGLUE_CONTACTS_CSV = [
  'id,organization,important,first_name,last_name,contact_type,title,location,primary_email,primary_phone,notes,additional_contact_items',
  '301,Acme Dental,Yes,Nora,Diaz,Employee,Office manager,Main office,nora@acme-dental.example,555-0101,Prefers email,',
  `302,Bright Clinic,No,Sam,Okafor,Vendor,,,,,"Call before visiting","[{""type"":""ContactEmail"",""value"":""sam@vendor.example""},{""type"":""ContactPhone"",""value"":""555-0199""}]"`,
].join('\n');

export const ITGLUE_CONFIGURATIONS_CSV = [
  'id,organization,name,configuration_type,configuration_status,hostname,primary_ip,default_gateway,mac_address,serial_number,asset_tag,manufacturer,model,operating_system,operating_system_notes,position,notes,installed_at,installed_by,purchased_at,purchased_by,warranty_expires_at,contact,location,configuration_interfaces',
  '1001,Acme Dental,Core switch,Managed Switch,Active,core-sw,10.1.0.2,10.1.0.1,00:11:22:33:44:01,FDO2001A,AT-100,Cisco,C9200L-24P,IOS-XE 17.9,,,Uplink on port 24,,,2024-02-01,,2029-02-01T00:00:00.000Z,,Main office,',
  '1002,Acme Dental,Front desk PC,Workstation,Active,reception,10.1.0.50,,00-11-22-33-44-04,DELL-0001,,Dell,OptiPlex 7010,Windows 11,,,,,,,,,,,',
  '1003,Bright Clinic,Clinic firewall,Firewall,Active,fw,not-an-ip,,,FGT60F001,,Fortinet,FortiGate 60F,FortiOS 7.4,,,,,,,,,,Clinic,',
].join('\n');

export const ITGLUE_DOMAINS_CSV = [
  'id,organization,name,registrar_name,expires_on,notes',
  '401,Acme Dental,acme-dental.example,Example Registrar,2027-03-01,Auto-renew on',
].join('\n');

export const ITGLUE_SSL_CSV = [
  'id,organization,name,issued_by,valid_until,updated_at',
  '501,Bright Clinic,portal.bright-clinic.example,Example CA,2026-12-31T00:00:00.000Z,2026-01-01',
].join('\n');

export const ITGLUE_DOCUMENTS_CSV = [
  'id,organization,name,expires_on,owner,publisher,locator,public,archived,help_center',
  '601,Acme Dental,Reboot order,,,,DOC-101-601,No,No,No',
].join('\n');

/** A flexible asset type IT Glue has no core kind for: an article per asset. */
export const ITGLUE_WIRELESS_CSV = [
  'id,organization,name,SSID,Security,VLAN,Notes',
  '701,Acme Dental,Staff Wi-Fi,Acme-Staff,WPA2-Enterprise,20,"Radius on the DC"',
].join('\n');

/** A flexible asset type that is an expiring record by its name. */
export const ITGLUE_LICENSING_CSV = [
  'id,organization,name,Seats,Expiration Date,Vendor',
  '801,Bright Clinic,Endpoint protection,25,2027-01-15,Example AV',
].join('\n');

export const ITGLUE_DOCUMENT_HTML = [
  '<html><head><title>Reboot order</title><script>alert("not an article")</script></head><body>',
  '<h1>Reboot order</h1>',
  '<p onclick="steal()">Power down in <strong>this</strong> order:</p>',
  '<ol><li>Modem</li><li>Firewall</li><li>Core switch</li></ol>',
  '<p><img src="diagram.png" alt="rack diagram"></p>',
  '<table><tr><th>Device</th><th>Wait</th></tr><tr><td>Firewall</td><td>2 min</td></tr></table>',
  '</body></html>',
].join('\n');

/** A PDF's first bytes, enough for the Worker to know it for one. */
const PDF_BYTES = '%PDF-1.4\n%âã\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n';

/** Zeros that deflate a thousand times smaller: a zip bomb's ratio, at a size a test can make. */
const BOMB_BYTES = 2_000_000;

export interface ItGlueFixtureOptions {
  /** Add entries a hostile archive carries: a name that climbs out, an encrypted entry, a bomb's ratio. */
  readonly hostile?: boolean;
}

/** The export as one ZIP, deflated, under the folder IT Glue names it by. */
export async function itGlueExport(options: ItGlueFixtureOptions = {}): Promise<Uint8Array> {
  const top = 'export-2026-11-01';
  const entries: FixtureEntry[] = [
    { name: `${top}/organizations.csv`, data: ITGLUE_ORGANIZATIONS_CSV },
    { name: `${top}/locations.csv`, data: ITGLUE_LOCATIONS_CSV },
    { name: `${top}/contacts.csv`, data: ITGLUE_CONTACTS_CSV },
    { name: `${top}/configurations.csv`, data: ITGLUE_CONFIGURATIONS_CSV },
    { name: `${top}/passwords.csv`, data: ITGLUE_PASSWORDS_CSV },
    { name: `${top}/domains.csv`, data: ITGLUE_DOMAINS_CSV },
    { name: `${top}/ssl-certificates.csv`, data: ITGLUE_SSL_CSV },
    { name: `${top}/documents.csv`, data: ITGLUE_DOCUMENTS_CSV },
    { name: `${top}/wireless.csv`, data: ITGLUE_WIRELESS_CSV },
    { name: `${top}/licensing.csv`, data: ITGLUE_LICENSING_CSV },
    {
      name: `${top}/Documents/Acme Dental/Runbooks/DOC-101-601 Reboot order/Reboot order.html`,
      data: ITGLUE_DOCUMENT_HTML,
    },
    {
      name: `${top}/Documents/Acme Dental/Runbooks/DOC-101-601 Reboot order/diagram.txt`,
      data: 'A stand-in for the document’s image, as plain text the Worker keeps.',
    },
    {
      name: `${top}/attachments/configurations/1001/switch-manual.pdf`,
      data: PDF_BYTES,
      deflate: false,
    },
    {
      name: `${top}/attachments/configurations/1001/setup.exe`,
      data: 'MZ\u0090\u0000not a program',
    },
  ];
  if (options.hostile === true) {
    entries.push(
      { name: `${top}/../../evil.csv`, data: 'id,name\n1,climbs out' },
      { name: `${top}/locked.csv`, data: 'secret', flags: 0x08_01 },
      { name: `${top}/bomb.csv`, data: new Uint8Array(BOMB_BYTES) },
    );
  }
  return await zipFixture(entries);
}
