// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  EXTRA_MACS_MAX_ENTRIES,
  IMPORT_SORTING_ROOM_NAME,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  RACK_MAX_UNITS,
  RACK_ROLE_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  VLAN_TAG_MAX,
  VLAN_TAG_MIN,
} from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { formatMac, isCidr, isIpAddress } from '../../shared/network.ts';
import { csvTable, keyedRows } from './csv.ts';
import { child, isLoose, type Loose, looseList, str } from './loose-json.ts';
import { guessType } from './mapping.ts';
import {
  csvRowToLoose,
  type ExportFile,
  type MigrationPlan,
  pickLooseField,
  type PlanRow,
  PlanRows,
  refOf,
  stripCidr,
  trimTo,
  walkExportFiles,
} from './migration.ts';
import type { ZipRefusal } from '../../shared/zip.ts';

// Full-dataset NetBox export importer: reads a combined REST API JSON bundle,
// individual DRF paginated JSON files (`{ results: [...] }`), bare JSON arrays,
// NetBox UI table CSVs, or a ZIP containing any mix of those. Every record
// passes through V1's import review queue ("imported, not yet verified") and
// never overwrites a hand-entered record without review.

const DEFAULT_CLIENT_NAME = 'NetBox import';
const DEFAULT_SITE_NAME = 'Unassigned site';

type BucketKey =
  | 'tenants'
  | 'sites'
  | 'locations'
  | 'racks'
  | 'devices'
  | 'interfaces'
  | 'cables'
  | 'vlans'
  | 'prefixes'
  | 'contacts'
  | 'contactAssignments';

const BUCKET_ALIASES: Readonly<Record<string, BucketKey>> = {
  tenant: 'tenants',
  tenants: 'tenants',
  site: 'sites',
  sites: 'sites',
  location: 'locations',
  locations: 'locations',
  rack: 'racks',
  racks: 'racks',
  device: 'devices',
  devices: 'devices',
  interface: 'interfaces',
  interfaces: 'interfaces',
  cable: 'cables',
  cables: 'cables',
  vlan: 'vlans',
  vlans: 'vlans',
  prefix: 'prefixes',
  prefixes: 'prefixes',
  contact: 'contacts',
  contacts: 'contacts',
  contactassignment: 'contactAssignments',
  contactassignments: 'contactAssignments',
  'contact assignments': 'contactAssignments',
  contact_assignments: 'contactAssignments',
};

interface Collected {
  readonly tenants: Loose[];
  readonly sites: Loose[];
  readonly locations: Loose[];
  readonly racks: Loose[];
  readonly devices: Loose[];
  readonly interfaces: Loose[];
  readonly cables: Loose[];
  readonly vlans: Loose[];
  readonly prefixes: Loose[];
  readonly contacts: Loose[];
  readonly contactAssignments: Loose[];
  readonly warnings: string[];
  readonly refused: ZipRefusal[];
}

function emptyCollected(): Collected {
  return {
    tenants: [],
    sites: [],
    locations: [],
    racks: [],
    devices: [],
    interfaces: [],
    cables: [],
    vlans: [],
    prefixes: [],
    contacts: [],
    contactAssignments: [],
    warnings: [],
    refused: [],
  };
}

function baseSlug(fileName: string): string {
  const leaf = fileName.split(/[\\/]/u).at(-1) ?? fileName;
  const stem = leaf.replace(/\.[^.]+$/u, '');
  return foldHeader(stem).replace(/^netbox\s+/u, '');
}

function bucketForName(fileName: string): BucketKey | null {
  const slug = baseSlug(fileName);
  const compact = slug.replaceAll(/\s+/gu, '');
  const exact = BUCKET_ALIASES[slug] ?? BUCKET_ALIASES[compact];
  if (exact !== undefined) {
    return exact;
  }
  const tokens = slug.split(/\s+/u).toReversed();
  for (const token of tokens) {
    const match = BUCKET_ALIASES[token];
    if (match !== undefined) {
      return match;
    }
  }
  return null;
}

/** Pull a readable text field from a NetBox REST object or a flat CSV row. */
function nestedText(record: Loose, key: string, ...subkeys: readonly string[]): string {
  const direct = record[key];
  if (isLoose(direct)) {
    for (const sub of subkeys.length > 0 ? subkeys : ['name', 'display', 'label', 'value']) {
      const value = str(direct, sub).trim();
      if (value !== '') {
        return value;
      }
    }
    return '';
  }
  return str(record, key).trim();
}

/** Pull an identifier (`id` on nested REST object, else string key) for cross-references. */
function refKey(record: Loose, key: string, idKey = `${key}_id`): string {
  const nested = child(record, key);
  if (nested !== undefined) {
    const nestedId = str(nested, 'id').trim();
    if (nestedId !== '') {
      return `id:${nestedId}`;
    }
    const nestedName = str(nested, 'name').trim() || str(nested, 'display').trim();
    if (nestedName !== '') {
      return `name:${nestedName.toLowerCase()}`;
    }
  }
  const rawId = str(record, idKey).trim();
  if (rawId !== '') {
    return `id:${rawId}`;
  }
  const flat = str(record, key).trim();
  return flat === '' ? '' : `name:${flat.toLowerCase()}`;
}

function ownKeys(record: Loose, fallbackName: string): string[] {
  const keys: string[] = [];
  const id = str(record, 'id').trim();
  if (id !== '') {
    keys.push(`id:${id}`);
  }
  const slug = str(record, 'slug').trim().toLowerCase();
  if (slug !== '') {
    keys.push(`slug:${slug}`);
  }
  const name = fallbackName.trim().toLowerCase();
  if (name !== '') {
    keys.push(`name:${name}`);
  }
  return keys;
}

function register(map: Map<string, string>, keys: readonly string[], value: string): void {
  for (const key of keys) {
    if (!map.has(key)) {
      map.set(key, value);
    }
  }
}

function readCsvFile(into: Collected, fileName: string, text: string): void {
  const bucket = bucketForName(fileName);
  if (bucket === null) {
    into.warnings.push(`${fileName} does not match a NetBox table name, so it was left out`);
    return;
  }
  const rows = keyedRows(csvTable(text));
  for (const row of rows) {
    into[bucket].push(csvRowToLoose(row));
  }
}

function readJsonFile(into: Collected, fileName: string, text: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    into.warnings.push(`${fileName} is not valid JSON, so it was left out`);
    return;
  }
  if (Array.isArray(parsed)) {
    const bucket = bucketForName(fileName);
    if (bucket === null) {
      into.warnings.push(`${fileName} is a JSON list whose NetBox resource could not be named`);
      return;
    }
    into[bucket].push(...looseList(parsed));
    return;
  }
  if (!isLoose(parsed)) {
    into.warnings.push(`${fileName} is not a NetBox JSON export, so it was left out`);
    return;
  }
  // DRF paginated list: { count, next, previous, results: [...] }.
  if (Array.isArray(parsed['results'])) {
    const bucket = bucketForName(fileName);
    if (bucket === null) {
      into.warnings.push(`${fileName} holds a paginated list whose NetBox resource is unknown`);
      return;
    }
    into[bucket].push(...looseList(parsed['results']));
    return;
  }
  let matchedAny = false;
  for (const [key, value] of Object.entries(parsed)) {
    const folded = foldHeader(key);
    const bucket = BUCKET_ALIASES[folded] ?? BUCKET_ALIASES[folded.replaceAll(/\s+/gu, '')];
    if (bucket === undefined) {
      continue;
    }
    const items = isLoose(value) && Array.isArray(value['results']) ? value['results'] : value;
    if (Array.isArray(items)) {
      into[bucket].push(...looseList(items));
      matchedAny = true;
    }
  }
  if (!matchedAny) {
    into.warnings.push(`${fileName} holds no recognized NetBox resource keys, so it was left out`);
  }
}

function positiveInt(raw: string, max: number): number | null {
  if (raw.trim() === '') {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return null;
  }
  const whole = Math.trunc(parsed);
  return whole >= 1 && whole <= max ? whole : null;
}

const VIRTUAL_INTERFACE_KINDS = new Set(['virtual', 'lag', 'bridge', 'loopback', 'other']);

function isVirtualInterface(iface: Loose): boolean {
  const kind = (
    nestedText(iface, 'type', 'value', 'label') || pickLooseField(iface, 'type')
  ).toLowerCase();
  return VIRTUAL_INTERFACE_KINDS.has(kind);
}

interface InterfaceSummary {
  readonly primaryMac: string;
  readonly extraMacs: readonly { readonly mac: string; readonly label: string }[];
  readonly lines: readonly string[];
}

function collectInterfaces(interfaces: readonly Loose[]): Map<string, InterfaceSummary> {
  const grouped = new Map<string, Loose[]>();
  for (const iface of interfaces) {
    const key = refKey(iface, 'device');
    if (key === '') {
      continue;
    }
    const list = grouped.get(key) ?? [];
    list.push(iface);
    grouped.set(key, list);
  }
  const summaries = new Map<string, InterfaceSummary>();
  for (const [deviceKey, list] of grouped.entries()) {
    const seenMacs = new Set<string>();
    let primaryMac = '';
    const extraMacs: { mac: string; label: string }[] = [];
    const lines: string[] = [];
    for (const iface of list) {
      const name = trimTo(
        str(iface, 'name').trim() || pickLooseField(iface, 'name'),
        SHORT_TEXT_MAX_LENGTH,
      );
      const kind = nestedText(iface, 'type', 'label', 'value') || pickLooseField(iface, 'type');
      const rawMac =
        nestedText(iface, 'primary_mac_address', 'mac_address', 'display') ||
        str(iface, 'mac_address').trim() ||
        pickLooseField(iface, 'mac address', 'mac');
      const mac = rawMac === '' ? null : formatMac(rawMac);
      if (mac !== null && !seenMacs.has(mac) && !isVirtualInterface(iface)) {
        seenMacs.add(mac);
        if (primaryMac === '') {
          primaryMac = mac;
        } else if (extraMacs.length < EXTRA_MACS_MAX_ENTRIES) {
          extraMacs.push({ mac, label: name });
        }
      }
      const mode = nestedText(iface, 'mode', 'label', 'value');
      const untagged = nestedText(iface, 'untagged_vlan', 'vid', 'name');
      const desc = str(iface, 'description').trim() || pickLooseField(iface, 'description');
      const enabled =
        iface['enabled'] === false || pickLooseField(iface, 'enabled').toLowerCase() === 'false';
      const detail = [
        kind,
        mac ?? '',
        mode,
        untagged === '' ? '' : `VLAN ${untagged}`,
        enabled ? 'disabled' : '',
        desc,
      ]
        .filter((part) => part !== '')
        .join(', ');
      if (name !== '') {
        lines.push(detail === '' ? name : `${name} (${detail})`);
      }
    }
    summaries.set(deviceKey, { primaryMac, extraMacs, lines });
  }
  return summaries;
}

function cableSide(
  cable: Loose,
  side: 'a' | 'b',
): { readonly deviceKey: string; readonly label: string } {
  const listKey = `${side}_terminations`;
  const terms = looseList(cable[listKey]);
  const first = terms[0];
  if (first !== undefined) {
    const obj = child(first, 'object') ?? first;
    const deviceKey = refKey(obj, 'device');
    const deviceName = nestedText(obj, 'device', 'name', 'display');
    const portName = str(obj, 'name').trim() || str(obj, 'display').trim();
    const label = [deviceName, portName].filter((part) => part !== '').join(' ');
    return { deviceKey, label };
  }
  const flatDevice = pickLooseField(
    cable,
    `side ${side} device`,
    `termination ${side} device`,
    `${side} device`,
  );
  const flatPort = pickLooseField(
    cable,
    `side ${side} name`,
    `termination ${side} name`,
    `${side} port`,
    `${side} interface`,
  );
  return {
    deviceKey: flatDevice === '' ? '' : `name:${flatDevice.toLowerCase()}`,
    label: [flatDevice, flatPort].filter((part) => part !== '').join(' '),
  };
}

class NetBoxPlanner extends PlanRows {
  readonly tenantRefs = new Map<string, string>();
  readonly siteRefs = new Map<string, string>();
  readonly siteClientRefs = new Map<string, string>();
  readonly locationRefs = new Map<string, string>();
  readonly rackRefs = new Map<string, string>();
  readonly rackSiteRefs = new Map<string, string>();
  readonly deviceRefs = new Map<string, string>();
  readonly warnings: string[];

  constructor(warnings: string[]) {
    super();
    this.warnings = warnings;
  }

  ensureClient(key: string, name: string): string {
    const existing = this.tenantRefs.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const clean = trimTo(name.trim() || DEFAULT_CLIENT_NAME, NAME_MAX_LENGTH);
    const ref = refOf('nb', 'client', key || clean.toLowerCase());
    this.once(ref, (made) => ({ kind: 'client', ref: made, name: clean }));
    if (key !== '') {
      this.tenantRefs.set(key, ref);
    }
    this.tenantRefs.set(`name:${clean.toLowerCase()}`, ref);
    return ref;
  }

  defaultClient(): string {
    return this.ensureClient('default', DEFAULT_CLIENT_NAME);
  }

  ensureSite(key: string, name: string, fallbackClient: () => string): string {
    const existing = this.siteRefs.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const clientRef = fallbackClient();
    const clean = trimTo(name.trim() || DEFAULT_SITE_NAME, NAME_MAX_LENGTH);
    const ref = refOf('nb', 'site', key || `${clientRef}:${clean.toLowerCase()}`);
    this.once(ref, (made) => ({ kind: 'property', ref: made, parent: clientRef, name: clean }));
    if (key !== '') {
      this.siteRefs.set(key, ref);
    }
    this.siteClientRefs.set(ref, clientRef);
    return ref;
  }

  sortingRoom(siteRef: string): string {
    const ref = refOf('nb', 'sorting', siteRef);
    return this.once(ref, (made) => ({
      kind: 'room',
      ref: made,
      parent: siteRef,
      name: IMPORT_SORTING_ROOM_NAME,
    }));
  }

  boundedNote(parent: string, heading: string, lines: readonly string[]): void {
    if (lines.length === 0) {
      return;
    }
    const text = trimTo(`${heading}\n${lines.join('\n')}`, NOTE_MAX_LENGTH);
    this.rows.push({ kind: 'note', parent, text });
  }
}

export interface NetBoxPlanOptions {
  readonly fileName: string;
  readonly asOf: string;
}

/**
 * Turn one or more NetBox export files (REST JSON bundle, DRF paginated endpoint
 * JSONs, table CSVs, or a ZIP archive) into a reviewable V1 migration plan.
 */
export async function netboxPlan(
  files: readonly ExportFile[],
  options: NetBoxPlanOptions,
): Promise<MigrationPlan> {
  const collected = emptyCollected();
  await walkExportFiles(files, {
    refused: collected.refused,
    onCsv: (name, text) => {
      readCsvFile(collected, name, text);
    },
    onJson: (name, text) => {
      readJsonFile(collected, name, text);
    },
    onOther: (name) => {
      collected.warnings.push(`${name} is not a JSON, CSV, or ZIP file, so it was left out`);
    },
  });

  const planner = new NetBoxPlanner(collected.warnings);

  for (const tenant of collected.tenants) {
    const name = (str(tenant, 'name').trim() || pickLooseField(tenant, 'name')).trim();
    if (name === '') {
      planner.warnings.push('A NetBox tenant had no name and was skipped');
      continue;
    }
    const keys = ownKeys(tenant, name);
    const ref = planner.ensureClient(keys[0] ?? `name:${name.toLowerCase()}`, name);
    register(planner.tenantRefs, keys, ref);
    planner.note(ref, [
      ['Description', str(tenant, 'description') || pickLooseField(tenant, 'description')],
      ['Comments', str(tenant, 'comments') || pickLooseField(tenant, 'comments')],
    ]);
  }

  for (const site of collected.sites) {
    const name = (str(site, 'name').trim() || pickLooseField(site, 'name')).trim();
    if (name === '') {
      planner.warnings.push('A NetBox site had no name and was skipped');
      continue;
    }
    const tenantKey = refKey(site, 'tenant');
    const tenantName = nestedText(site, 'tenant') || pickLooseField(site, 'tenant');
    const clientRef =
      tenantKey === '' ? planner.defaultClient() : planner.ensureClient(tenantKey, tenantName);
    const keys = ownKeys(site, name);
    const ref = refOf('nb', 'site', keys[0] ?? name.toLowerCase());
    const addressRaw = (
      str(site, 'physical_address') || pickLooseField(site, 'physical address', 'address')
    ).replaceAll(/\r?\n/gu, ', ');
    planner.rows.push({
      kind: 'property',
      ref,
      parent: clientRef,
      name: trimTo(name, NAME_MAX_LENGTH),
      addressLine1: trimTo(addressRaw, SHORT_TEXT_MAX_LENGTH),
      addressLine2: '',
      city: trimTo(pickLooseField(site, 'city'), SHORT_TEXT_MAX_LENGTH),
      region: trimTo(
        nestedText(site, 'region') || pickLooseField(site, 'region', 'state'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      postalCode: trimTo(pickLooseField(site, 'postal code', 'zip'), SHORT_TEXT_MAX_LENGTH),
    });
    register(planner.siteRefs, keys, ref);
    planner.siteClientRefs.set(ref, clientRef);
    planner.note(ref, [
      ['Facility', str(site, 'facility') || pickLooseField(site, 'facility')],
      ['Status', nestedText(site, 'status', 'label', 'value')],
      ['Description', str(site, 'description') || pickLooseField(site, 'description')],
      ['Comments', str(site, 'comments') || pickLooseField(site, 'comments')],
    ]);
  }

  for (const location of collected.locations) {
    const rawName = (str(location, 'name').trim() || pickLooseField(location, 'name')).trim();
    if (rawName === '') {
      continue;
    }
    const parentName = nestedText(location, 'parent') || pickLooseField(location, 'parent');
    const label = parentName === '' ? rawName : `${parentName} / ${rawName}`;
    const siteKey = refKey(location, 'site');
    const siteName = nestedText(location, 'site') || pickLooseField(location, 'site');
    const siteRef = planner.ensureSite(siteKey, siteName, () => planner.defaultClient());
    const keys = ownKeys(location, rawName);
    const ref = refOf('nb', 'loc', keys[0] ?? `${siteRef}:${label.toLowerCase()}`);
    planner.rows.push({
      kind: 'room',
      ref,
      parent: siteRef,
      name: trimTo(label, NAME_MAX_LENGTH),
    });
    register(planner.locationRefs, keys, ref);
  }

  for (const rack of collected.racks) {
    const name = (str(rack, 'name').trim() || pickLooseField(rack, 'name')).trim();
    if (name === '') {
      planner.warnings.push('A NetBox rack had no name and was skipped');
      continue;
    }
    const siteKey = refKey(rack, 'site');
    const siteName = nestedText(rack, 'site') || pickLooseField(rack, 'site');
    const siteRef = planner.ensureSite(siteKey, siteName, () => planner.defaultClient());
    const locKey = refKey(rack, 'location');
    const roomRef =
      (locKey === '' ? undefined : planner.locationRefs.get(locKey)) ??
      planner.sortingRoom(siteRef);
    const units = positiveInt(
      str(rack, 'u_height') || pickLooseField(rack, 'u height', 'height'),
      RACK_MAX_UNITS,
    );
    const role = trimTo(
      nestedText(rack, 'role') || pickLooseField(rack, 'role'),
      RACK_ROLE_MAX_LENGTH,
    );
    const keys = ownKeys(rack, name);
    const ref = refOf('nb', 'rack', keys[0] ?? `${siteRef}:${name.toLowerCase()}`);
    planner.rows.push({
      kind: 'rack',
      ref,
      parent: roomRef,
      name: trimTo(name, NAME_MAX_LENGTH),
      units,
      role,
    });
    register(planner.rackRefs, keys, ref);
    planner.rackSiteRefs.set(ref, siteRef);
  }

  const ifaceByDevice = collectInterfaces(collected.interfaces);
  const deviceEntries: {
    readonly order: number;
    readonly row: PlanRow;
    readonly note: () => void;
  }[] = [];

  for (const device of collected.devices) {
    const name = (str(device, 'name').trim() || pickLooseField(device, 'name')).trim();
    if (name === '') {
      planner.warnings.push('A NetBox device had no name and was skipped');
      continue;
    }
    const siteKey = refKey(device, 'site');
    const siteName = nestedText(device, 'site') || pickLooseField(device, 'site');
    const rackKey = refKey(device, 'rack');
    const rackRef = rackKey === '' ? '' : (planner.rackRefs.get(rackKey) ?? '');
    const tenantKey = refKey(device, 'tenant');
    const tenantName = nestedText(device, 'tenant') || pickLooseField(device, 'tenant');
    const siteRef =
      (rackRef === '' ? undefined : planner.rackSiteRefs.get(rackRef)) ??
      planner.ensureSite(siteKey, siteName, () =>
        tenantKey === '' ? planner.defaultClient() : planner.ensureClient(tenantKey, tenantName),
      );
    const keys = ownKeys(device, name);
    const ref = refOf('nb', 'dev', keys[0] ?? `${siteRef}:${name.toLowerCase()}`);
    register(planner.deviceRefs, keys, ref);

    const deviceType = child(device, 'device_type');
    const make = trimTo(
      nestedText(deviceType ?? device, 'manufacturer') ||
        pickLooseField(device, 'manufacturer', 'make'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const model = trimTo(
      (deviceType === undefined ? '' : str(deviceType, 'model').trim()) ||
        pickLooseField(device, 'device type', 'model'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const role =
      nestedText(device, 'role') ||
      nestedText(device, 'device_role') ||
      pickLooseField(device, 'role', 'device role');
    const serial = trimTo(
      str(device, 'serial').trim() || pickLooseField(device, 'serial number', 'serial'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const rawIp =
      nestedText(device, 'primary_ip4', 'address') ||
      nestedText(device, 'primary_ip', 'address') ||
      nestedText(device, 'primary_ip6', 'address') ||
      pickLooseField(device, 'primary ipv4', 'primary ip', 'ip address');
    const strippedIp = stripCidr(rawIp);
    const ipAddress = isIpAddress(strippedIp) ? strippedIp : '';
    const position =
      rackRef === ''
        ? null
        : positiveInt(
            str(device, 'position') || pickLooseField(device, 'position'),
            RACK_MAX_UNITS,
          );
    const units = positiveInt(
      (deviceType === undefined ? '' : str(deviceType, 'u_height')) ||
        pickLooseField(device, 'u height', 'height'),
      RACK_MAX_UNITS,
    );
    const ifaceSummary = keys
      .map((key) => ifaceByDevice.get(key))
      .find((entry) => entry !== undefined);
    const row: PlanRow = {
      kind: 'item',
      ref,
      parent: siteRef,
      type: guessType([role, model, make, name]),
      name: trimTo(name, NAME_MAX_LENGTH),
      make,
      model,
      serial,
      ipAddress,
      macAddress: ifaceSummary?.primaryMac ?? '',
      ...(ifaceSummary !== undefined && ifaceSummary.extraMacs.length > 0
        ? { extraMacs: [...ifaceSummary.extraMacs] }
        : {}),
      firmware: '',
      rack: rackRef,
      units,
    };
    deviceEntries.push({
      order: position === null ? Number.MAX_SAFE_INTEGER : -position,
      row,
      note: () => {
        planner.note(ref, [
          ['NetBox role', role],
          // A rack here is its devices in order, so the unit NetBox names is kept in words.
          ['Rack position in NetBox', position === null ? '' : `U${String(position)}`],
          ['Asset tag', str(device, 'asset_tag') || pickLooseField(device, 'asset tag')],
          ['Platform', nestedText(device, 'platform') || pickLooseField(device, 'platform')],
          ['Status', nestedText(device, 'status', 'label', 'value')],
          ['Description', str(device, 'description') || pickLooseField(device, 'description')],
          ['Comments', str(device, 'comments') || pickLooseField(device, 'comments')],
        ]);
        if (ifaceSummary !== undefined && ifaceSummary.lines.length > 0) {
          planner.boundedNote(ref, 'Interfaces (NetBox):', ifaceSummary.lines);
        }
      },
    });
  }
  for (const entry of deviceEntries.toSorted((a, b) => a.order - b.order)) {
    planner.rows.push(entry.row);
    entry.note();
  }

  // Group prefixes by VLAN so each VLAN carries its primary CIDR subnet.
  const prefixesByVlan = new Map<string, string[]>();
  const orphanPrefixes = new Map<string, string[]>();
  for (const prefix of collected.prefixes) {
    const cidr = (str(prefix, 'prefix').trim() || pickLooseField(prefix, 'prefix')).trim();
    if (!isCidr(cidr)) {
      if (cidr !== '') {
        planner.warnings.push(`Prefix "${cidr}" is not a valid CIDR and was skipped`);
      }
      continue;
    }
    const vlanKey = refKey(prefix, 'vlan');
    if (vlanKey !== '') {
      const list = prefixesByVlan.get(vlanKey) ?? [];
      list.push(cidr);
      prefixesByVlan.set(vlanKey, list);
      continue;
    }
    const siteKey = refKey(prefix, 'site') || refKey(prefix, 'scope');
    const tenantKey = refKey(prefix, 'tenant');
    const parent =
      (siteKey === '' ? undefined : planner.siteRefs.get(siteKey)) ??
      (tenantKey === '' ? undefined : planner.tenantRefs.get(tenantKey)) ??
      planner.defaultClient();
    const desc = str(prefix, 'description').trim() || pickLooseField(prefix, 'description');
    const list = orphanPrefixes.get(parent) ?? [];
    list.push(desc === '' ? cidr : `${cidr} — ${desc}`);
    orphanPrefixes.set(parent, list);
  }

  for (const vlan of collected.vlans) {
    const rawTag = (str(vlan, 'vid') || pickLooseField(vlan, 'vid', 'vlan id', 'tag')).trim();
    const tag = Number(rawTag);
    const name = (str(vlan, 'name').trim() || pickLooseField(vlan, 'name')).trim();
    if (!Number.isInteger(tag) || tag < VLAN_TAG_MIN || tag > VLAN_TAG_MAX) {
      planner.warnings.push(
        `VLAN "${name || rawTag}" has an invalid tag (${rawTag}) and was skipped`,
      );
      continue;
    }
    const siteKey = refKey(vlan, 'site');
    const tenantKey = refKey(vlan, 'tenant');
    const parent =
      (siteKey === '' ? undefined : planner.siteRefs.get(siteKey)) ??
      (tenantKey === '' ? undefined : planner.tenantRefs.get(tenantKey)) ??
      planner.defaultClient();
    const keys = ownKeys(vlan, name);
    const cidrs = keys.flatMap((key) => prefixesByVlan.get(key) ?? []);
    const uniqueCidrs = [...new Set(cidrs)];
    const [primary = '', ...extraCidrs] = uniqueCidrs;
    const notes = [
      str(vlan, 'description').trim() || pickLooseField(vlan, 'description'),
      extraCidrs.length === 0 ? '' : `Additional prefixes: ${extraCidrs.join(', ')}`,
    ]
      .filter((part) => part !== '')
      .join('\n');
    planner.rows.push({
      kind: 'vlan',
      parent,
      tag,
      name: trimTo(name || `VLAN ${String(tag)}`, SHORT_TEXT_MAX_LENGTH),
      subnet: trimTo(primary, SHORT_TEXT_MAX_LENGTH),
      gateway: '',
      notes: trimTo(notes, NOTE_MAX_LENGTH),
    });
  }
  for (const [parent, lines] of orphanPrefixes.entries()) {
    planner.boundedNote(parent, 'Unassigned IPAM prefixes (NetBox):', lines);
  }

  // Record NetBox cables as structured device notes so patch maps stay searchable.
  const cablesByDevice = new Map<string, string[]>();
  for (const cable of collected.cables) {
    const a = cableSide(cable, 'a');
    const b = cableSide(cable, 'b');
    if (a.label === '' && b.label === '') {
      continue;
    }
    const type = nestedText(cable, 'type', 'label', 'value') || pickLooseField(cable, 'type');
    const label = str(cable, 'label').trim() || pickLooseField(cable, 'label');
    const color = str(cable, 'color').trim() || pickLooseField(cable, 'color');
    const len = str(cable, 'length').trim() || pickLooseField(cable, 'length');
    const unit =
      nestedText(cable, 'length_unit', 'value', 'label') || pickLooseField(cable, 'length unit');
    const meta = [label, type, color, len === '' ? '' : `${len}${unit === '' ? '' : ` ${unit}`}`]
      .filter((part) => part !== '')
      .join(', ');
    const line = `${a.label || '?'} ↔ ${b.label || '?'}${meta === '' ? '' : ` (${meta})`}`;
    const targetRef = planner.deviceRefs.get(a.deviceKey) ?? planner.deviceRefs.get(b.deviceKey);
    if (targetRef === undefined) {
      planner.warnings.push(`Cable "${line}" named no imported device, so it was left out`);
      continue;
    }
    const list = cablesByDevice.get(targetRef) ?? [];
    list.push(line);
    cablesByDevice.set(targetRef, list);
  }
  for (const [deviceRef, lines] of cablesByDevice.entries()) {
    planner.boundedNote(deviceRef, 'Cables (NetBox):', lines);
  }

  // Contacts, assigned via contact_assignments (REST) or flat Site/Tenant CSV columns.
  const assignmentByContact = new Map<string, string>();
  for (const assignment of collected.contactAssignments) {
    const contactKey = refKey(assignment, 'contact');
    const objType = (
      str(assignment, 'object_type').trim() || str(assignment, 'content_type').trim()
    ).toLowerCase();
    const objId = str(assignment, 'object_id').trim();
    if (contactKey === '' || objId === '') {
      continue;
    }
    const target = objType.includes('site')
      ? planner.siteRefs.get(`id:${objId}`)
      : objType.includes('tenant')
        ? planner.tenantRefs.get(`id:${objId}`)
        : undefined;
    if (target !== undefined) {
      assignmentByContact.set(contactKey, target);
    }
  }
  for (const contact of collected.contacts) {
    const name = (str(contact, 'name').trim() || pickLooseField(contact, 'name')).trim();
    if (name === '') {
      continue;
    }
    const keys = ownKeys(contact, name);
    const siteKey = refKey(contact, 'site');
    const tenantKey = refKey(contact, 'tenant');
    const parent =
      keys.map((key) => assignmentByContact.get(key)).find((entry) => entry !== undefined) ??
      (siteKey === '' ? undefined : planner.siteRefs.get(siteKey)) ??
      (tenantKey === '' ? undefined : planner.tenantRefs.get(tenantKey)) ??
      planner.defaultClient();
    planner.rows.push({
      kind: 'contact',
      parent,
      name: trimTo(name, NAME_MAX_LENGTH),
      role: trimTo(
        str(contact, 'title').trim() || pickLooseField(contact, 'title', 'role'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      phone: trimTo(
        str(contact, 'phone').trim() || pickLooseField(contact, 'phone'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      email: trimTo(
        str(contact, 'email').trim() || pickLooseField(contact, 'email'),
        SHORT_TEXT_MAX_LENGTH,
      ),
    });
  }

  return {
    source: 'netbox-export',
    fileName: options.fileName,
    asOf: options.asOf,
    rows: planner.rows,
    files: [],
    warnings: planner.warnings,
    refused: collected.refused,
  };
}
