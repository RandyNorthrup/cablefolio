// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { htmlToArticleBody } from '../../shared/article-import.ts';
import { IMPORT_SORTING_ROOM_NAME, IMPORT_UNPLACED_PROPERTY_NAME } from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { formatMac, isCidr, isIpAddress } from '../../shared/network.ts';
import { cellOf, csvTable, keyedRows } from './csv.ts';
import { exportDate } from './itglue-export.ts';
import { isLoose, type Loose, looseList, str } from './loose-json.ts';
import { guessType } from './mapping.ts';
import {
  type ExportFile,
  type MigrationPlan,
  type PlanRow,
  PlanRows,
  refOf,
  walkExportFiles,
} from './migration.ts';
import { readHuduPasswords } from './passwords.ts';
import type { RecordKind } from '../../shared/schemas/record.ts';
import type { ZipRefusal } from '../../shared/zip.ts';

// A Hudu export. Hudu's own export (Admin › Export Data, or the weekly copy to
// S3) is a ZIP of CSVs: companies, one CSV per asset layout (People, Locations,
// Network Devices …), the knowledge base's articles, the passwords, and their
// relations. Racks, IPAM, website monitoring, and expirations are in no CSV
// Hudu writes (its feedback board has asked since 2025), so their API's JSON is
// read beside it: a file of `rack_storages`, `rack_storage_items`, `networks`,
// `vlans`, `websites`, or `expirations`. Field names follow Hudu's API (the
// spec its own client libraries are generated from); the CSV headers Hudu does
// not publish are matched by folded name, so `Company Name` and `company_name`
// read alike.
//
// A company becomes a client, with its address as a property; an asset of a
// People layout a contact, of a Locations layout a property, of a license,
// domain, certificate, or contract layout an expiring record, of a layout of
// devices (or one whose fields say device: an IP, a MAC, a serial, a model) a
// device not yet placed in a room; any other asset an article listing its
// fields. An article becomes an article, a password a sealed vault entry
// related to its asset, a monitored website a domain record with the expiry
// Hudu holds for it, a network a VLAN carrying its subnet, and a rack a rack
// in the property's sorting room with its devices in their order.

/** One file the person picked: a ZIP of CSVs, a CSV, or a JSON file of the API. */
export type HuduFile = ExportFile;

/** A record of any source as folded keys to text: a CSV row, or an API object with its fields lifted. */
type Fields = ReadonlyMap<string, string>;

function fieldsOf(record: Loose): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [key, value] of Object.entries(record)) {
    if (key === 'fields') {
      for (const field of looseList(value)) {
        fields.set(foldHeader(str(field, 'label')), str(field, 'value'));
      }
    } else if (typeof value !== 'object' || value === null) {
      fields.set(foldHeader(key), str(record, key));
    }
  }
  return fields;
}

/** What the files hold, by kind, before any row is planned. */
class Collected {
  readonly companies: Fields[] = [];
  /** Each asset with the layout it belongs to. */
  readonly assets: { readonly layout: string; readonly fields: Fields }[] = [];
  readonly articles: Fields[] = [];
  readonly passwords: string[] = [];
  readonly websites: Fields[] = [];
  readonly expirations: Fields[] = [];
  readonly networks: Fields[] = [];
  readonly vlans: Fields[] = [];
  readonly racks: Fields[] = [];
  readonly rackItems: Fields[] = [];
  readonly warnings: string[] = [];
  readonly refused: ZipRefusal[] = [];
}

/** The JSON keys Hudu's API answers each list under. */
const JSON_KINDS = {
  companies: 'companies',
  assets: 'assets',
  articles: 'articles',
  asset_passwords: 'passwords',
  websites: 'websites',
  expirations: 'expirations',
  networks: 'networks',
  vlans: 'vlans',
  rack_storages: 'racks',
  rack_storage_items: 'rackItems',
} as const satisfies Readonly<Record<string, keyof Collected>>;
type JsonKey = keyof typeof JSON_KINDS;

function isJsonKey(key: string): key is JsonKey {
  return Object.hasOwn(JSON_KINDS, key);
}

/** A JSON file of the API: a keyed list, or a bare one named by the file. */
function readJson(into: Collected, name: string, text: string): void {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    into.warnings.push(`${name} is not valid JSON, so it was left out`);
    return;
  }
  const lists: [JsonKey, Loose[]][] = [];
  if (isLoose(json)) {
    for (const [key, value] of Object.entries(json)) {
      if (isJsonKey(key)) {
        lists.push([key, looseList(value)]);
      }
    }
  } else {
    const key = foldHeader(name.replace(/\.json$/iu, '')).replaceAll(' ', '_');
    if (isJsonKey(key)) {
      lists.push([key, looseList(json)]);
    }
  }
  if (lists.length === 0) {
    into.warnings.push(`${name} holds none of the lists a Hudu export has, so it was left out`);
  }
  for (const [key, list] of lists) {
    const kind = JSON_KINDS[key];
    if (kind === 'passwords') {
      into.passwords.push(JSON.stringify({ asset_passwords: list }));
    } else if (kind === 'assets') {
      into.assets.push(
        ...list.map((asset) => ({
          layout: str(asset, 'asset_type') || str(asset, 'asset_layout_name'),
          fields: fieldsOf(asset),
        })),
      );
    } else {
      into[kind].push(...list.map((entry) => fieldsOf(entry)));
    }
  }
}

/** A CSV of the export, by its base name; any name Hudu does not give a list is an asset layout. */
function readCsv(into: Collected, name: string, text: string): void {
  const base = foldHeader((name.split('/').at(-1) ?? name).replace(/\.csv$/iu, ''));
  const rows = keyedRows(csvTable(text));
  switch (base) {
    case 'companies':
    case 'clients': {
      into.companies.push(...rows);
      return;
    }
    case 'knowledge base articles':
    case 'articles': {
      into.articles.push(...rows);
      return;
    }
    case 'asset passwords':
    case 'passwords': {
      into.passwords.push(text);
      return;
    }
    case 'websites': {
      into.websites.push(...rows);
      return;
    }
    case 'relations': {
      into.warnings.push(
        'relations.csv was left out: a relation between two records is linked by hand',
      );
      return;
    }
    default: {
      into.assets.push(
        ...rows.map((fields) => ({
          layout: cellOf(fields, 'asset type', 'asset layout') || base,
          fields,
        })),
      );
    }
  }
}

async function collect(files: readonly HuduFile[]): Promise<Collected> {
  const into = new Collected();
  await walkExportFiles(files, {
    refused: into.refused,
    onCsv: (name, text) => {
      readCsv(into, name, text);
    },
    onJson: (name, text) => {
      readJson(into, name, text);
    },
    onOther: (name, text) => {
      readCsv(into, name, text);
    },
  });
  return into;
}

/** What an asset layout is, by the words in its name. */
type AssetShape = 'contact' | 'property' | 'device' | RecordKind | 'article';

const LAYOUT_SHAPES: readonly (readonly [AssetShape, RegExp])[] = [
  ['contact', /\b(?:people|person|contacts?|staff|users?)\b/iu],
  ['property', /\b(?:locations?|sites?|offices?|buildings?)\b/iu],
  ['ssl_certificate', /\b(?:ssl|tls|certificates?)\b/iu],
  ['domain', /\b(?:domains?|websites?)\b/iu],
  ['licence', /\blicen[cs]/iu],
  ['contract', /\b(?:contracts?|agreements?|warrant)/iu],
  [
    'device',
    /\b(?:devices?|computers?|servers?|workstations?|laptops?|printers?|switch(?:es)?|firewalls?|routers?|access points?|wireless|network|ups|nas|cameras?|phones?|equipment|hardware)\b/iu,
  ],
];

/** The fields that say an asset of an unknown layout is a device. */
const DEVICE_FIELDS = [
  'ip address',
  'ip',
  'mac address',
  'mac',
  'serial',
  'serial number',
  'primary serial',
  'model',
  'primary model',
  'hostname',
];

function shapeOf(layout: string, fields: Fields): AssetShape {
  const found = LAYOUT_SHAPES.find(([, words]) => words.test(layout))?.[0];
  if (found !== undefined) {
    return found;
  }
  return DEVICE_FIELDS.some((key) => (fields.get(key) ?? '').trim() !== '') ? 'device' : 'article';
}

/** The keys an asset's own name, company, and identity are under; every other field is a fact of it. */
const ASSET_KEYS = new Set([
  'id',
  'name',
  'company name',
  'company',
  'company id',
  'asset type',
  'asset layout',
  'asset layout id',
  'archived',
  'slug',
  'url',
  'created at',
  'updated at',
  'object type',
  'cards',
]);

const EXPIRY_FIELDS = [
  'expires',
  'expiration',
  'expiration date',
  'expiry',
  'expires on',
  'valid until',
  'renewal date',
  'end date',
];

class Planner extends PlanRows {
  readonly warnings: string[] = [];
  private readonly companies = new Map<string, string>();
  private readonly companyById = new Map<string, string>();
  private readonly sitePending = new Map<string, Fields | null>();
  readonly locations = new Map<string, string>();
  readonly assets = new Set<string>();

  addCompany(fields: Fields): void {
    const name = cellOf(fields, 'name', 'company name').trim();
    if (name === '') {
      return;
    }
    const id = cellOf(fields, 'id').trim();
    const ref = refOf('hudu', 'company', id === '' ? name.toLowerCase() : id);
    this.rows.push({ kind: 'client', ref, name });
    this.companies.set(name.toLowerCase(), ref);
    if (id !== '') {
      this.companyById.set(id, ref);
    }
    this.sitePending.set(ref, cellOf(fields, 'address line 1') === '' ? null : fields);
    this.note(ref, [
      ['Nickname', cellOf(fields, 'nickname')],
      ['Type', cellOf(fields, 'company type')],
      ['Phone', cellOf(fields, 'phone number', 'phone')],
      ['Fax', cellOf(fields, 'fax number', 'fax')],
      ['Website', cellOf(fields, 'website')],
      ['ID number', cellOf(fields, 'id number')],
      ['Country', cellOf(fields, 'country name', 'country')],
      ['Notes', cellOf(fields, 'notes')],
    ]);
  }

  /** The client a record names by company name or id; null when the export has no such company. */
  company(fields: Fields): string | null {
    const byId = this.companyById.get(cellOf(fields, 'company id').trim());
    return (
      byId ??
      this.companies.get(cellOf(fields, 'company name', 'company').trim().toLowerCase()) ??
      null
    );
  }

  /** A company's site: its address as a property, made when the company has one or something needs it. */
  site(companyRef: string): string {
    return this.once(refOf(companyRef, 'site'), (ref) => {
      const address = this.sitePending.get(companyRef) ?? null;
      return {
        kind: 'property',
        ref,
        parent: companyRef,
        name: address === null ? IMPORT_UNPLACED_PROPERTY_NAME : cellOf(address, 'address line 1'),
        addressLine1: address === null ? '' : cellOf(address, 'address line 1'),
        addressLine2: address === null ? '' : cellOf(address, 'address line 2'),
        city: address === null ? '' : cellOf(address, 'city'),
        region: address === null ? '' : cellOf(address, 'state'),
        postalCode: address === null ? '' : cellOf(address, 'zip'),
      };
    });
  }

  /** Every company with an address gets its site, whether or not anything is filed there. */
  sitesWithAddresses(): void {
    for (const [ref, address] of this.sitePending) {
      if (address !== null) {
        this.site(ref);
      }
    }
  }

  /** A property's room for what the export does not place: made when first needed. */
  room(propertyRef: string): string {
    return this.once(refOf(propertyRef, 'room'), (ref) => ({
      kind: 'room',
      ref,
      parent: propertyRef,
      name: IMPORT_SORTING_ROOM_NAME,
    }));
  }
}

/** An asset's facts beyond its name and identity, as "Label: value". */
function facts(fields: Fields, used: readonly string[] = []): [string, string][] {
  return [...fields.entries()]
    .filter(([key, value]) => !ASSET_KEYS.has(key) && !used.includes(key) && value.trim() !== '')
    .map(([key, value]) => [key.replace(/^./u, (first) => first.toUpperCase()), value.trim()]);
}

/** An asset's own fields, as a Hudu layout writes them (primary fields, then the layout's labels). */
function deviceRow(
  planner: Planner,
  companyRef: string,
  layout: string,
  fields: Fields,
  rack: { ref: string; units: number | null } | null,
): PlanRow {
  const name = cellOf(fields, 'name', 'hostname').trim();
  const make = cellOf(fields, 'primary manufacturer', 'manufacturer', 'make', 'vendor');
  const model = cellOf(fields, 'primary model', 'model');
  const ip = cellOf(fields, 'ip address', 'ip', 'primary ip').trim();
  const used = [
    'hostname',
    'primary manufacturer',
    'manufacturer',
    'make',
    'vendor',
    'primary model',
    'model',
    'primary serial',
    'serial',
    'serial number',
    'ip address',
    'ip',
    'primary ip',
    'mac address',
    'mac',
    'firmware',
    'operating system',
    'warranty expires',
    'warranty',
  ];
  const id = cellOf(fields, 'id').trim();
  const ref = id === '' ? '' : refOf('hudu', 'asset', id);
  if (ref !== '') {
    planner.assets.add(ref);
  }
  return {
    kind: 'item',
    ref,
    parent: planner.site(companyRef),
    rack: rack?.ref ?? '',
    units: rack?.units ?? null,
    type: guessType([layout, model, make, name]),
    name,
    make,
    model,
    serial: cellOf(fields, 'primary serial', 'serial', 'serial number'),
    ipAddress: isIpAddress(ip) ? ip : '',
    macAddress: formatMac(cellOf(fields, 'mac address', 'mac')) ?? '',
    firmware: cellOf(fields, 'firmware', 'operating system'),
    warrantyEnds: exportDate(cellOf(fields, 'warranty expires', 'warranty')) || null,
    extras: [['Hudu layout', layout] as [string, string], ...facts(fields, used)].map(
      ([key, value]) => ({ key, value }),
    ),
  };
}

/** Where each racked asset sits: its rack's ref, its height, and its place top-down. */
function rackPlaces(
  planner: Planner,
  collected: Collected,
): Map<string, { ref: string; units: number | null; order: number; note: string }> {
  const places = new Map<
    string,
    { ref: string; units: number | null; order: number; note: string }
  >();
  for (const rack of collected.racks) {
    const companyRef = planner.company(rack);
    if (companyRef === null) {
      continue;
    }
    const location = planner.locations.get(cellOf(rack, 'location id'));
    const property = location ?? planner.site(companyRef);
    const ref = refOf('hudu', 'rack', cellOf(rack, 'id'));
    const height = Number(cellOf(rack, 'height'));
    planner.rows.push({
      kind: 'rack',
      ref,
      parent: planner.room(property),
      name: cellOf(rack, 'name') || `Rack ${cellOf(rack, 'id')}`,
      units: Number.isInteger(height) && height > 0 ? height : null,
      role: '',
    });
    planner.note(ref, [['Description', cellOf(rack, 'description')]]);
    const items = collected.rackItems
      .filter((item) => cellOf(item, 'rack storage id') === cellOf(rack, 'id'))
      .toSorted((a, b) => Number(cellOf(b, 'end unit')) - Number(cellOf(a, 'end unit')));
    for (const [order, item] of items.entries()) {
      const asset = cellOf(item, 'asset id');
      const start = Number(cellOf(item, 'start unit'));
      const end = Number(cellOf(item, 'end unit'));
      const units =
        Number.isInteger(start) && Number.isInteger(end) && end >= start ? end - start + 1 : null;
      if (asset === '') {
        planner.note(ref, [
          [
            `Units ${cellOf(item, 'start unit')}–${cellOf(item, 'end unit')}`,
            cellOf(item, 'reserved message') || 'Reserved',
          ],
        ]);
        continue;
      }
      places.set(refOf('hudu', 'asset', asset), {
        ref,
        units,
        order,
        note: `U${String(start)}–U${String(end)} in Hudu`,
      });
    }
  }
  return places;
}

function readAssets(planner: Planner, collected: Collected): void {
  // Locations first: a rack or a device may name one as its site.
  for (const { layout, fields } of collected.assets) {
    const companyRef = planner.company(fields);
    if (companyRef === null || shapeOf(layout, fields) !== 'property') {
      continue;
    }
    const id = cellOf(fields, 'id').trim();
    const ref = refOf('hudu', 'location', id === '' ? cellOf(fields, 'name').toLowerCase() : id);
    planner.rows.push({
      kind: 'property',
      ref,
      parent: companyRef,
      name: cellOf(fields, 'name') || layout,
      addressLine1: cellOf(fields, 'address', 'address 1', 'address line 1', 'street'),
      addressLine2: cellOf(fields, 'address 2', 'address line 2'),
      city: cellOf(fields, 'city'),
      region: cellOf(fields, 'state', 'region', 'province'),
      postalCode: cellOf(fields, 'zip', 'postal code', 'postcode'),
    });
    if (id !== '') {
      planner.locations.set(id, ref);
    }
  }
  const places = rackPlaces(planner, collected);
  const devices: { order: number; row: PlanRow }[] = [];
  for (const { layout, fields } of collected.assets) {
    const companyRef = planner.company(fields);
    if (companyRef === null) {
      planner.warnings.push(
        `The ${layout} asset "${cellOf(fields, 'name')}" names no company in the export, so it was left out`,
      );
      continue;
    }
    const shape = shapeOf(layout, fields);
    const name = cellOf(fields, 'name').trim();
    switch (shape) {
      case 'property': {
        break;
      }
      case 'contact': {
        planner.rows.push({
          kind: 'contact',
          parent: companyRef,
          name,
          role: cellOf(fields, 'title', 'role', 'job title', 'position'),
          email: cellOf(fields, 'email', 'email address', 'primary mail'),
          phone: cellOf(fields, 'phone', 'phone number', 'mobile', 'office phone'),
        });
        break;
      }
      case 'device': {
        const ref = refOf('hudu', 'asset', cellOf(fields, 'id'));
        const place = places.get(ref) ?? null;
        const row = deviceRow(planner, companyRef, layout, fields, place);
        devices.push({ order: place === null ? Number.MAX_SAFE_INTEGER : place.order, row });
        break;
      }
      case 'article': {
        planner.rows.push({
          kind: 'article',
          parent: companyRef,
          title: `${layout}: ${name || 'untitled'}`,
          body: `${facts(fields)
            .map(([label, value]) => `- **${label}:** ${value.replaceAll(/\s*\n\s*/gu, ' ')}`)
            .join('\n')}\n`,
          folder: layout,
        });
        break;
      }
      case 'ssl_certificate':
      case 'domain':
      case 'licence':
      case 'contract':
      case 'warranty':
      case 'zone':
      case 'other': {
        planner.rows.push({
          kind: 'record',
          parent: companyRef,
          recordKind: shape,
          name: name || layout,
          identifier: cellOf(fields, 'serial', 'license key', 'licence key', 'key', 'fingerprint'),
          expiresOn: exportDate(cellOf(fields, ...EXPIRY_FIELDS)),
          renewalNotes: facts(fields, EXPIRY_FIELDS)
            .map(([label, value]) => `${label}: ${value}`)
            .join('\n'),
        });
        break;
      }
    }
  }
  // Racked devices go in rack order, top down, so each lands in its place in the elevation.
  planner.rows.push(...devices.toSorted((a, b) => a.order - b.order).map((device) => device.row));
}

function readArticles(planner: Planner, collected: Collected): void {
  for (const fields of collected.articles) {
    const title = cellOf(fields, 'name', 'title').trim();
    const companyRef = planner.company(fields);
    if (companyRef === null) {
      planner.warnings.push(
        `The article "${title}" belongs to Hudu's central knowledge base, not a company, so it was left out`,
      );
      continue;
    }
    const { body } = htmlToArticleBody(cellOf(fields, 'content', 'body'));
    planner.rows.push({
      kind: 'article',
      parent: companyRef,
      title: title || 'Untitled article',
      body,
      folder: cellOf(fields, 'folder name', 'folder'),
    });
  }
}

/** A website's host, the name a domain record goes by. */
function hostOf(address: string): string {
  try {
    return new URL(address.includes('://') ? address : `https://${address}`).hostname;
  } catch {
    return address.trim();
  }
}

function readWebsites(planner: Planner, collected: Collected): void {
  for (const site of collected.websites) {
    const companyRef = planner.company(site);
    const address = cellOf(site, 'name', 'url');
    if (companyRef === null || address.trim() === '') {
      continue;
    }
    const expiring = (type: string) =>
      exportDate(
        cellOf(
          collected.expirations.find(
            (entry) =>
              foldHeader(cellOf(entry, 'expiration type')) === type &&
              cellOf(entry, 'expirationable id') === cellOf(site, 'id') &&
              foldHeader(cellOf(entry, 'expirationable type')) === 'website',
          ) ?? new Map<string, string>(),
          'date',
        ),
      );
    const host = hostOf(address);
    planner.rows.push({
      kind: 'record',
      parent: companyRef,
      recordKind: 'domain',
      name: host,
      identifier: address.trim() === host ? '' : address.trim(),
      expiresOn: expiring('domain'),
      renewalNotes: cellOf(site, 'notes'),
    });
    const certificate = expiring('ssl certificate');
    if (certificate !== '') {
      planner.rows.push({
        kind: 'record',
        parent: companyRef,
        recordKind: 'ssl_certificate',
        name: host,
        identifier: '',
        expiresOn: certificate,
        renewalNotes: '',
      });
    }
  }
}

/** The largest 802.1Q tag. */
const VLAN_TAG_MAX = 4094;

function readIpam(planner: Planner, collected: Collected): void {
  const vlans = new Map(collected.vlans.map((vlan) => [cellOf(vlan, 'id'), vlan]));
  const used = new Set<string>();
  for (const network of collected.networks) {
    const companyRef = planner.company(network);
    if (companyRef === null) {
      continue;
    }
    const address = cellOf(network, 'address').trim();
    const vlan = vlans.get(cellOf(network, 'vlan id'));
    const tag = Number(vlan === undefined ? '' : cellOf(vlan, 'vlan id'));
    const taken = `${companyRef}|${String(tag)}`;
    if (
      vlan === undefined ||
      !Number.isInteger(tag) ||
      tag < 1 ||
      tag > VLAN_TAG_MAX ||
      used.has(taken)
    ) {
      planner.note(companyRef, [
        [
          `Network ${address}`,
          [cellOf(network, 'name'), cellOf(network, 'description')]
            .filter((part) => part !== '')
            .join(' — ') || 'From Hudu IPAM',
        ],
      ]);
      continue;
    }
    used.add(taken);
    vlans.delete(cellOf(network, 'vlan id'));
    planner.rows.push({
      kind: 'vlan',
      parent: companyRef,
      tag,
      name: cellOf(vlan, 'name') || cellOf(network, 'name') || `VLAN ${String(tag)}`,
      subnet: isCidr(address) ? address : '',
      notes: [cellOf(network, 'description'), cellOf(network, 'notes'), cellOf(vlan, 'description')]
        .filter((part) => part !== '')
        .join('\n'),
    });
  }
  // A VLAN no network carries is still a VLAN of its company.
  for (const vlan of vlans.values()) {
    const companyRef = planner.company(vlan);
    const tag = Number(cellOf(vlan, 'vlan id'));
    if (
      companyRef === null ||
      !Number.isInteger(tag) ||
      tag < 1 ||
      tag > VLAN_TAG_MAX ||
      used.has(`${companyRef}|${String(tag)}`)
    ) {
      continue;
    }
    used.add(`${companyRef}|${String(tag)}`);
    planner.rows.push({
      kind: 'vlan',
      parent: companyRef,
      tag,
      name: cellOf(vlan, 'name') || `VLAN ${String(tag)}`,
      notes: cellOf(vlan, 'description'),
    });
  }
}

function readPasswords(planner: Planner, collected: Collected): void {
  for (const text of collected.passwords) {
    const file = readHuduPasswords(text);
    for (const skip of file.skipped) {
      planner.warnings.push(`Password row ${String(skip.row)} (${skip.label}): ${skip.reason}`);
    }
    for (const entry of file.entries) {
      const companyRef = planner.company(new Map([['company name', entry.client]]));
      if (companyRef === null) {
        planner.warnings.push(
          `The password "${entry.label}" names no company in the export, so it was left out`,
        );
        continue;
      }
      planner.rows.push({
        kind: 'vault',
        parent: companyRef,
        label: entry.label,
        category: entry.category,
        username: entry.username,
        password: entry.password,
        totpSeed: entry.totpSeed,
        notes: entry.notes,
        link: planner.assets.has(entry.link) ? entry.link : '',
      });
    }
  }
}

export interface HuduOptions {
  readonly fileName: string;
  readonly asOf: string;
}

/** The plan for a Hudu export and any API files beside it. Throws in words when nothing in them is Hudu's. */
export async function huduPlan(
  files: readonly HuduFile[],
  options: HuduOptions,
): Promise<MigrationPlan> {
  const collected = await collect(files);
  if (collected.companies.length === 0) {
    throw new Error(
      'No companies found: a Hudu export starts with its companies (companies.csv or the API’s companies)',
    );
  }
  const planner = new Planner();
  for (const company of collected.companies) {
    planner.addCompany(company);
  }
  planner.sitesWithAddresses();
  readAssets(planner, collected);
  readArticles(planner, collected);
  readWebsites(planner, collected);
  readIpam(planner, collected);
  readPasswords(planner, collected);
  return {
    source: 'hudu-export',
    fileName: options.fileName,
    asOf: options.asOf,
    rows: planner.rows,
    files: [],
    warnings: [...collected.warnings, ...planner.warnings],
    refused: collected.refused,
  };
}
