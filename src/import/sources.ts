// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { foldHeader } from '../../shared/import-origin.ts';
import { csvTable, type RawTable } from './csv.ts';
import { IMPORT_FIELDS, type ImportField, type SourceRules } from './mapping.ts';
import type { ItemType } from '../../shared/item-types.ts';
import type { ImportSourceId } from '../../shared/schemas/import.ts';

// Where a file can come from. Each source is a label for the picker, the
// kinds of file it takes, the column preset the mapping starts from
// (header names as `foldHeader` writes them), and, for the tools with a
// vocabulary of their own, how a type is read from it. A JSON source also
// says where its device objects sit in the document and which keys are
// worth a column, so a UniFi dump of a hundred keys a device does not
// become a hundred columns to map.

export type FileKind = 'csv' | 'json';

export interface ImportSource extends SourceRules {
  readonly id: ImportSourceId;
  readonly label: string;
  readonly accepts: readonly FileKind[];
  /** One line under the picker. */
  readonly hint: string;
  /** For JSON: the device objects in the document, or null when it is not this shape. */
  readonly records?: (json: unknown) => readonly Record<string, unknown>[] | null;
  /** For JSON: the keys (folded) that become columns; every primitive key when absent. */
  readonly keys?: readonly string[];
}

type Columns = Readonly<Partial<Record<ImportField, readonly string[]>>>;

/** Header names most exports agree on; each source adds its own in front. */
const COMMON: Columns = {
  name: ['name', 'device name', 'display name', 'custom name', 'hostname', 'host name', 'device'],
  make: ['make', 'vendor', 'manufacturer', 'brand'],
  model: ['model', 'product', 'hardware'],
  serial: ['serial', 'serial number', 'serial no', 'sn'],
  ipAddress: ['ip address', 'ip', 'ipv4', 'ipv4 address', 'ip addr', 'lan ip'],
  macAddress: ['mac address', 'mac', 'hardware address', 'hw address', 'physical address'],
  firmware: ['firmware', 'firmware version', 'version', 'software version', 'sw version'],
  type: ['type', 'device type', 'kind', 'category'],
  ssid: ['ssid', 'network name'],
  channel: ['channel'],
};

function columns(own: Columns): Columns {
  const merged: Partial<Record<ImportField, readonly string[]>> = {};
  for (const field of IMPORT_FIELDS) {
    const names = [...(own[field] ?? []), ...(COMMON[field] ?? [])];
    if (names.length > 0) {
      merged[field] = names;
    }
  }
  return merged;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRecordList(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((entry) => isRecord(entry));
}

function recordsIn(value: unknown): Record<string, unknown>[] | null {
  return isRecordList(value) ? value : null;
}

/**
 * The device objects of a document: a bare array, the array under one of
 * the given keys, or failing those the first array of objects at the top.
 */
function recordsUnder(json: unknown, keys: readonly string[]): Record<string, unknown>[] | null {
  const bare = recordsIn(json);
  if (bare !== null) {
    return bare;
  }
  if (!isRecord(json)) {
    return null;
  }
  for (const value of [...keys.map((key) => json[key]), ...Object.values(json)]) {
    const found = recordsIn(value);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** Meraki model prefixes name the product line, which is the type. */
const MERAKI_PREFIXES: readonly (readonly [string, ItemType])[] = [
  ['MR', 'access_point'],
  ['CW', 'access_point'],
  ['MS', 'switch'],
  ['C9', 'switch'],
  ['MX', 'firewall'],
  ['Z', 'router'],
  ['MG', 'router'],
  ['MV', 'camera'],
  ['MT', 'other'],
];

/** UniFi's `type` field: the product family in four letters. */
const UNIFI_TYPES: Readonly<Record<string, ItemType>> = {
  uap: 'access_point',
  usw: 'switch',
  ugw: 'router',
  usg: 'router',
  udm: 'router',
  uxg: 'router',
  ucg: 'router',
};

const GENERIC: ImportSource = {
  id: 'generic',
  label: 'Spreadsheet or other export',
  accepts: ['csv', 'json'],
  hint: 'Any CSV with a header row, or a JSON array of objects; map the columns yourself.',
  columns: columns({}),
  records: (json) => recordsUnder(json, ['devices', 'data', 'items', 'hosts', 'results', 'rows']),
};

/**
 * Fing (desktop or app). The CSV export's headers are read as they come
 * ("IP Address", "MAC Address", "Vendor", "Device Type", "Name",
 * "Hostname", "Model"). The JSON export has no published schema; the field
 * names assumed here are a `devices` array (or a bare array) whose objects
 * carry `ip`, `mac`, `vendor`, `type`, `name`, `hostname`, and `model` —
 * the same ideas under the same words, which the common preset already
 * folds.
 */
const FING: ImportSource = {
  id: 'fing',
  label: 'Fing scan (CSV or JSON)',
  accepts: ['csv', 'json'],
  hint: 'A Fing export: IP and MAC addresses, vendor, device type, and names.',
  columns: columns({ name: ['name', 'custom name', 'hostname'], type: ['device type', 'type'] }),
  records: (json) => recordsUnder(json, ['devices']),
  keys: ['ip', 'mac', 'vendor', 'type', 'name', 'hostname', 'model', 'firmware'],
};

const MERAKI: ImportSource = {
  id: 'meraki',
  label: 'Meraki organization inventory (CSV)',
  accepts: ['csv'],
  hint: 'Dashboard → Organization → Inventory, downloaded as CSV: serial, MAC, model, name, network.',
  columns: columns({ extra: ['network', 'order number'] }),
  make: 'Cisco Meraki',
  typeOf: (values) => {
    const model = values.model.trim().toUpperCase();
    const match = MERAKI_PREFIXES.find(([prefix]) => model.startsWith(prefix));
    return match === undefined ? null : match[1];
  },
};

/**
 * UniFi. The Network application's device list (`data[]` with `mac`,
 * `model`, `name`, `ip`, `version`, `type`, `serial`) and the Site Manager
 * API's (`data[]` of hosts, each with `devices[]` carrying `mac`, `model`,
 * `name`, `ip`, `firmwareVersion`, `productLine`, `shortname`), or a bare
 * array of either.
 */
const UNIFI: ImportSource = {
  id: 'unifi',
  label: 'UniFi device list (JSON)',
  accepts: ['json'],
  hint: 'The Network application or Site Manager API device list, saved as JSON.',
  columns: columns({
    firmware: ['firmware version', 'version'],
    type: ['type', 'product line', 'shortname'],
  }),
  records: (json) => {
    const hosts = recordsUnder(json, ['data']);
    if (hosts === null) {
      return null;
    }
    // Site Manager nests the devices under each host; the Network app lists them flat.
    const nested = hosts.flatMap((host) => recordsIn(host['devices']) ?? []);
    return nested.length > 0 ? nested : hosts;
  },
  keys: [
    'mac',
    'model',
    'name',
    'ip',
    'version',
    'firmware version',
    'type',
    'product line',
    'shortname',
    'serial',
    'hostname',
  ],
  typeOf: (values) => UNIFI_TYPES[values.type.trim().toLowerCase()] ?? null,
};

/** WiFi Explorer: one row per network seen, so each BSSID becomes an access point. */
const WIFI_EXPLORER: ImportSource = {
  id: 'wifi-explorer',
  label: 'WiFi Explorer scan (CSV)',
  accepts: ['csv'],
  hint: 'Every BSSID becomes an access point with its SSID and channel in the Wi-Fi details.',
  columns: columns({ macAddress: ['bssid'], extra: ['security', 'band', 'mode'] }),
  fixedType: 'access_point',
};

/**
 * IT Glue configurations (a migration rather than a scan). The CSV export and
 * the CSV import template share their columns — Name, Hostname, Primary IP, MAC
 * Address, Serial Number, Asset Tag, Manufacturer, Model, Configuration Type,
 * Configuration Status, Operating System, Location — in either "Title Case" or
 * `snake_case`, which fold to the same names. The API's JSON export lists
 * `data[]`, each with the same facts under `attributes` ("primary-ip",
 * "manufacturer-name", "model-name", "configuration-type-name"). A
 * configuration type is free text per organization ("Managed Switch", "Wireless
 * Access Point", "Workstation"), which the word table reads; what it cannot
 * read stays `other` for the person to set. The organization, asset tag,
 * status, operating system, and location travel as extras, so nothing is lost.
 */
const ITGLUE: ImportSource = {
  id: 'itglue',
  label: 'IT Glue configurations (CSV or JSON)',
  accepts: ['csv', 'json'],
  hint: 'Configurations exported from IT Glue: name, hostname, primary IP, MAC, serial, make, model, type.',
  columns: columns({
    ipAddress: ['primary ip'],
    make: ['manufacturer name'],
    model: ['model name'],
    type: ['configuration type', 'configuration type name'],
    firmware: ['operating system', 'operating system name'],
    extra: [
      'organization',
      'organization name',
      'asset tag',
      'configuration status',
      'configuration status name',
      'location',
      'location name',
      'warranty expires at',
    ],
  }),
  records: (json) => {
    const entries = recordsUnder(json, ['data', 'configurations']);
    if (entries === null) {
      return null;
    }
    // The API wraps each configuration's facts in `attributes`; a plain export does not.
    return entries.map((entry) => (isRecord(entry['attributes']) ? entry['attributes'] : entry));
  },
  keys: [
    'name',
    'hostname',
    'primary ip',
    'mac address',
    'serial number',
    'asset tag',
    'manufacturer name',
    'manufacturer',
    'model name',
    'model',
    'configuration type name',
    'configuration type',
    'configuration status name',
    'configuration status',
    'operating system name',
    'operating system',
    'location name',
    'location',
    'organization name',
    'organization',
    'warranty expires at',
  ],
};

/**
 * Hudu assets. An asset export names its primary facts "Primary Serial",
 * "Primary MAC", "Primary IP", "Primary Manufacturer", "Primary Model", and the
 * asset's type by its layout ("Asset Type"); the layout's own fields follow as
 * their own columns. The API's JSON lists `assets[]` with the same facts as
 * `primary_*` keys and the layout fields as `fields[]` of `{ label, value }`,
 * which are lifted into columns here so a "Hostname" or "IP Address" field maps
 * like any header. The company and archive state travel as extras.
 */
function hoistHuduFields(asset: Record<string, unknown>): Record<string, unknown> {
  const fields = asset['fields'];
  if (!isRecordList(fields)) {
    return asset;
  }
  const lifted: Record<string, unknown> = { ...asset };
  delete lifted['fields'];
  for (const field of fields) {
    const label = field['label'];
    if (typeof label === 'string' && label !== '' && !(label in lifted)) {
      lifted[label] = field['value'];
    }
  }
  return lifted;
}

const HUDU: ImportSource = {
  id: 'hudu',
  label: 'Hudu assets (CSV or JSON)',
  accepts: ['csv', 'json'],
  hint: 'Assets exported from Hudu: the primary serial, MAC, IP, make, and model, the asset type, and the layout’s fields.',
  columns: columns({
    serial: ['primary serial'],
    macAddress: ['primary mac'],
    ipAddress: ['primary ip'],
    make: ['primary manufacturer'],
    model: ['primary model'],
    type: ['asset type', 'asset layout', 'asset layout name'],
    firmware: ['operating system'],
    extra: ['company', 'company name', 'archived', 'location'],
  }),
  records: (json) => {
    const assets = recordsUnder(json, ['assets', 'data']);
    return assets === null ? null : assets.map((asset) => hoistHuduFields(asset));
  },
};

export const IMPORT_SOURCE_LIST: readonly ImportSource[] = [
  GENERIC,
  FING,
  MERAKI,
  UNIFI,
  WIFI_EXPLORER,
  ITGLUE,
  HUDU,
];

export function importSource(id: ImportSourceId): ImportSource {
  const source = IMPORT_SOURCE_LIST.find((entry) => entry.id === id);
  if (source === undefined) {
    throw new Error(`Unknown import source ${id}`);
  }
  return source;
}

/** By the name's extension, else by the first character of the text. */
export function fileKind(name: string, text: string): FileKind {
  const extension = name.toLowerCase().split('.').at(-1) ?? '';
  if (extension === 'json') {
    return 'json';
  }
  if (['csv', 'tsv', 'txt'].includes(extension)) {
    return 'csv';
  }
  const first = text.trimStart()[0];
  return first === '{' || first === '[' ? 'json' : 'csv';
}

function cellText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

/**
 * Objects as a table: one column per key (the source's, else every key
 * holding a string, number, or boolean anywhere in the list), in the order
 * first seen; a missing key is an empty cell.
 */
export function tableFromRecords(
  records: readonly Record<string, unknown>[],
  keep?: readonly string[],
): RawTable {
  const headers: string[] = [];
  for (const record of records) {
    for (const [key, value] of Object.entries(record)) {
      const kept = keep === undefined ? cellText(value) !== '' : keep.includes(foldHeader(key));
      if (kept && !headers.includes(key)) {
        headers.push(key);
      }
    }
  }
  return {
    headers,
    rows: records.map((record) => headers.map((key) => cellText(record[key]))),
  };
}

/** The file as a table for the mapping step; throws in words when it cannot be one. */
export function parseFile(source: ImportSource, kind: FileKind, text: string): RawTable {
  if (!source.accepts.includes(kind)) {
    throw new Error(`${source.label} does not come as ${kind.toUpperCase()}`);
  }
  if (kind === 'csv') {
    return csvTable(text);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON');
  }
  const records = source.records?.(json) ?? null;
  if (records === null || records.length === 0) {
    throw new Error(`No devices found: the JSON is not shaped like ${source.label}`);
  }
  return tableFromRecords(records, source.keys);
}
