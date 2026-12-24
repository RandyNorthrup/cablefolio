// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  EXTRA_MACS_MAX_ENTRIES,
  IMPORT_UNPLACED_PROPERTY_NAME,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { formatMac, isIpAddress } from '../../shared/network.ts';
import { csvTable, keyedRows } from './csv.ts';
import { exportDate } from './itglue-export.ts';
import { child, isLoose, type Loose, looseList, str } from './loose-json.ts';
import { guessType } from './mapping.ts';
import {
  csvRowToLoose,
  type ExportFile,
  type MigrationPlan,
  pickLooseField,
  PlanRows,
  refOf,
  stripCidr,
  trimTo,
  walkExportFiles,
} from './migration.ts';
import type { CloudSource } from '../../shared/schemas/import-batch.ts';
import type { ZipRefusal } from '../../shared/zip.ts';

// Microsoft 365 / Entra ID and Google Workspace point-in-time snapshot
// importer: reads Microsoft Graph JSON, Google Admin SDK JSON, Admin Center /
// Admin Console CSV exports, or a ZIP bundle into client-scoped V1 review rows
// — users as contacts, licenses and domains as expiring/tracked records, and
// Intune / Entra / ChromeOS / mobile endpoints as unplaced devices — every
// entry explicitly labeled "as of <date>". Zero live polling.

export interface CloudSnapshotOptions {
  readonly source: CloudSource;
  readonly fileName: string;
  readonly asOf: string;
}

type Bucket = 'users' | 'licenses' | 'domains' | 'devices';

interface CloudCollected {
  readonly users: Loose[];
  readonly licenses: Loose[];
  readonly domains: Loose[];
  readonly devices: Loose[];
  readonly warnings: string[];
  readonly refused: ZipRefusal[];
}

function classifyByName(fileName: string): Bucket | null {
  const leaf = (fileName.split(/[\\/]/u).at(-1) ?? fileName).toLowerCase();
  if (leaf.includes('user') || leaf.includes('member') || leaf.includes('people')) {
    return 'users';
  }
  if (leaf.includes('licen') || leaf.includes('sku') || leaf.includes('subscri')) {
    return 'licenses';
  }
  if (leaf.includes('domain')) {
    return 'domains';
  }
  if (
    leaf.includes('device') ||
    leaf.includes('intune') ||
    leaf.includes('endpoint') ||
    leaf.includes('chromeos') ||
    leaf.includes('mobile')
  ) {
    return 'devices';
  }
  return null;
}

function classifyCsvHeaders(headers: readonly string[]): Bucket | null {
  const folded = new Set(headers.map((header) => foldHeader(header)));
  if (
    folded.has('domain name') ||
    (folded.has('domain') && (folded.has('verified') || folded.has('isverified')))
  ) {
    return 'domains';
  }
  if (
    folded.has('sku part number') ||
    folded.has('skupartnumber') ||
    folded.has('sku name') ||
    folded.has('consumed units') ||
    folded.has('product name')
  ) {
    return 'licenses';
  }
  if (
    folded.has('device name') ||
    folded.has('serial number') ||
    folded.has('operating system') ||
    folded.has('annotated asset id') ||
    folded.has('wifi mac address') ||
    folded.has('os version')
  ) {
    return 'devices';
  }
  if (
    folded.has('user principal name') ||
    folded.has('email address required') ||
    folded.has('email address') ||
    folded.has('display name')
  ) {
    return 'users';
  }
  return null;
}

function readCloudJson(into: CloudCollected, fileName: string, text: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    into.warnings.push(`${fileName} is not valid JSON, so it was left out`);
    return;
  }
  if (Array.isArray(parsed)) {
    const bucket = classifyByName(fileName);
    if (bucket === null) {
      into.warnings.push(`${fileName} is a JSON list whose snapshot kind could not be guessed`);
      return;
    }
    into[bucket].push(...looseList(parsed));
    return;
  }
  if (!isLoose(parsed)) {
    into.warnings.push(`${fileName} is not a valid snapshot JSON file`);
    return;
  }
  // Combined snapshot object keys across Microsoft Graph and Google Admin SDK.
  const keyMap: readonly (readonly [string, Bucket])[] = [
    ['users', 'users'],
    ['subscribedSkus', 'licenses'],
    ['subscribed_skus', 'licenses'],
    ['licenses', 'licenses'],
    ['licences', 'licenses'],
    ['domains', 'domains'],
    ['devices', 'devices'],
    ['managedDevices', 'devices'],
    ['managed_devices', 'devices'],
    ['chromeosdevices', 'devices'],
    ['mobiledevices', 'devices'],
  ];
  let matched = false;
  for (const [key, bucket] of keyMap) {
    const value = parsed[key];
    const list = isLoose(value) && Array.isArray(value['value']) ? value['value'] : value;
    if (Array.isArray(list)) {
      into[bucket].push(...looseList(list));
      matched = true;
    }
  }
  if (matched) {
    return;
  }
  // Single Graph `{ value: [...] }` or Google License Manager `{ items: [...] }`.
  const singleList = Array.isArray(parsed['value'])
    ? parsed['value']
    : Array.isArray(parsed['items'])
      ? parsed['items']
      : null;
  if (singleList !== null) {
    const odata = str(parsed, '@odata.context').toLowerCase();
    const inferred = odata.includes('subscribedskus')
      ? 'licenses'
      : odata.includes('domains')
        ? 'domains'
        : odata.includes('device')
          ? 'devices'
          : odata.includes('users')
            ? 'users'
            : classifyByName(fileName);
    if (inferred !== null) {
      into[inferred].push(...looseList(singleList));
      return;
    }
  }
  into.warnings.push(
    `${fileName} holds no recognized Microsoft 365 or Google Workspace snapshot lists`,
  );
}

function readCloudCsv(into: CloudCollected, fileName: string, text: string): void {
  const table = csvTable(text);
  const bucket = classifyCsvHeaders(table.headers) ?? classifyByName(fileName);
  if (bucket === null) {
    into.warnings.push(`${fileName} does not match users, licenses, domains, or devices columns`);
    return;
  }
  for (const row of keyedRows(table)) {
    into[bucket].push(csvRowToLoose(row));
  }
}

function firstStringFromArray(value: unknown): string {
  if (!Array.isArray(value)) {
    return '';
  }
  for (const entry of value) {
    if (typeof entry === 'string' && entry.trim() !== '') {
      return entry.trim();
    }
    if (isLoose(entry)) {
      const candidate = str(entry, 'value').trim() || str(entry, 'address').trim();
      if (candidate !== '') {
        return candidate;
      }
    }
  }
  return '';
}

function collectDeviceMacs(rawList: readonly (readonly [string, string])[]): {
  readonly primary: string;
  readonly extra: readonly { readonly mac: string; readonly label: string }[];
} {
  const seen = new Set<string>();
  let primary = '';
  const extra: { mac: string; label: string }[] = [];
  for (const [label, raw] of rawList) {
    if (raw.trim() === '') {
      continue;
    }
    const mac = formatMac(raw);
    if (mac === null || seen.has(mac)) {
      continue;
    }
    seen.add(mac);
    if (primary === '') {
      primary = mac;
    } else if (extra.length < EXTRA_MACS_MAX_ENTRIES) {
      extra.push({ mac, label });
    }
  }
  return { primary, extra };
}

class CloudPlanner extends PlanRows {
  private unplacedRef: string | null = null;

  unplacedProperty(): string {
    if (this.unplacedRef === null) {
      this.unplacedRef = refOf('cloud', 'unplaced');
      this.once(this.unplacedRef, (ref) => ({
        kind: 'property',
        ref,
        parent: '',
        name: IMPORT_UNPLACED_PROPERTY_NAME,
      }));
    }
    return this.unplacedRef;
  }
}

function emitM365Licenses(planner: CloudPlanner, rows: readonly Loose[], stamp: string): void {
  for (const row of rows) {
    const sku =
      str(row, 'skuPartNumber').trim() ||
      pickLooseField(row, 'sku part number', 'product name', 'license', 'name', 'sku');
    if (sku === '') {
      continue;
    }
    const prepaid = child(row, 'prepaidUnits');
    const enabled =
      (prepaid === undefined ? '' : str(prepaid, 'enabled').trim()) ||
      pickLooseField(row, 'enabled', 'total', 'total licenses', 'valid licenses', 'purchased');
    const consumed =
      str(row, 'consumedUnits').trim() ||
      pickLooseField(row, 'consumed units', 'assigned', 'assigned licenses');
    const status = str(row, 'capabilityStatus').trim() || pickLooseField(row, 'status');
    const skuId = str(row, 'skuId').trim() || pickLooseField(row, 'sku id', 'id');
    const countSummary =
      consumed !== '' && enabled !== ''
        ? `${consumed} of ${enabled} assigned`
        : consumed === ''
          ? enabled === ''
            ? ''
            : `${enabled} enabled`
          : `${consumed} assigned`;
    const notes = [stamp, countSummary, status === '' ? '' : `Status: ${status}`]
      .filter((part) => part !== '')
      .join(' · ');
    planner.rows.push({
      kind: 'record',
      parent: '',
      recordKind: 'licence',
      name: trimTo(sku, NAME_MAX_LENGTH),
      identifier: trimTo(skuId || sku, SHORT_TEXT_MAX_LENGTH),
      expiresOn: exportDate(pickLooseField(row, 'expires on', 'renewal date', 'expiration date')),
      renewalNotes: trimTo(notes, NOTE_MAX_LENGTH),
    });
  }
}

function emitGoogleLicenses(planner: CloudPlanner, rows: readonly Loose[], stamp: string): void {
  // Google Enterprise License Manager API returns one object per user assignment
  // (`userId` + `skuId` + `skuName`). Aggregate those into one record per SKU.
  const assignmentCounts = new Map<string, { name: string; product: string; count: number }>();
  const summaryRows: Loose[] = [];
  for (const row of rows) {
    const userId = str(row, 'userId').trim();
    const skuId = str(row, 'skuId').trim();
    if (userId !== '' && skuId !== '') {
      const current = assignmentCounts.get(skuId) ?? {
        name: str(row, 'skuName').trim() || skuId,
        product: str(row, 'productName').trim(),
        count: 0,
      };
      current.count += 1;
      assignmentCounts.set(skuId, current);
    } else {
      summaryRows.push(row);
    }
  }
  for (const [skuId, info] of assignmentCounts.entries()) {
    const label =
      info.product === '' || info.name.includes(info.product)
        ? info.name
        : `${info.product} — ${info.name}`;
    planner.rows.push({
      kind: 'record',
      parent: '',
      recordKind: 'licence',
      name: trimTo(label, NAME_MAX_LENGTH),
      identifier: trimTo(skuId, SHORT_TEXT_MAX_LENGTH),
      expiresOn: '',
      renewalNotes: trimTo(`${stamp} · ${String(info.count)} assigned`, NOTE_MAX_LENGTH),
    });
  }
  emitM365Licenses(planner, summaryRows, stamp);
}

/**
 * Turn exported Microsoft 365 / Entra ID or Google Workspace JSON/CSV/ZIP files
 * into a client-scoped V1 migration plan explicitly labeled with `asOf`.
 */
export async function cloudSnapshotPlan(
  files: readonly ExportFile[],
  options: CloudSnapshotOptions,
): Promise<MigrationPlan> {
  const collected: CloudCollected = {
    users: [],
    licenses: [],
    domains: [],
    devices: [],
    warnings: [],
    refused: [],
  };
  await walkExportFiles(files, {
    refused: collected.refused,
    onCsv: (name, text) => {
      readCloudCsv(collected, name, text);
    },
    onJson: (name, text) => {
      readCloudJson(collected, name, text);
    },
    onOther: (name) => {
      collected.warnings.push(`${name} is not a JSON, CSV, or ZIP file, so it was left out`);
    },
  });

  const isGoogle = options.source === 'google-workspace-snapshot';
  const sourceWord = isGoogle ? 'Google Workspace' : 'Microsoft 365 / Entra';
  const stamp = `${sourceWord} snapshot as of ${options.asOf}`;
  const planner = new CloudPlanner();

  // Users -> client contacts.
  for (const user of collected.users) {
    const googleName = child(user, 'name');
    const first =
      str(googleName, 'givenName').trim() ||
      str(user, 'givenName').trim() ||
      pickLooseField(user, 'first name required', 'first name');
    const last =
      str(googleName, 'familyName').trim() ||
      str(user, 'surname').trim() ||
      pickLooseField(user, 'last name required', 'last name');
    const email =
      str(user, 'mail').trim() ||
      str(user, 'primaryEmail').trim() ||
      str(user, 'userPrincipalName').trim() ||
      pickLooseField(
        user,
        'email address required',
        'email address',
        'user principal name',
        'email',
      );
    const displayName =
      str(user, 'displayName').trim() ||
      str(googleName, 'fullName').trim() ||
      pickLooseField(user, 'display name', 'name') ||
      [first, last].filter((part) => part !== '').join(' ') ||
      email;
    if (displayName === '') {
      collected.warnings.push('Skipped a user row with no display name or email');
      continue;
    }
    const orgs = looseList(user['organizations']);
    const title =
      str(user, 'jobTitle').trim() ||
      str(orgs[0], 'title').trim() ||
      pickLooseField(user, 'title', 'job title', 'role');
    const dept =
      str(user, 'department').trim() ||
      str(orgs[0], 'department').trim() ||
      str(user, 'orgUnitPath').trim() ||
      pickLooseField(user, 'department', 'org unit path');
    const suspended =
      user['accountEnabled'] === false ||
      user['suspended'] === true ||
      pickLooseField(user, 'block credential', 'status').toLowerCase() === 'true' ||
      pickLooseField(user, 'status').toLowerCase() === 'suspended';
    const role = [title, dept === '/' ? '' : dept, suspended ? 'disabled' : '']
      .filter((part) => part !== '')
      .join(' · ');
    const phone =
      str(user, 'mobilePhone').trim() ||
      firstStringFromArray(user['businessPhones']) ||
      firstStringFromArray(user['phones']) ||
      pickLooseField(user, 'work phone', 'business phone', 'mobile phone', 'phone');
    planner.rows.push({
      kind: 'contact',
      parent: '',
      name: trimTo(displayName, NAME_MAX_LENGTH),
      role: trimTo(role, SHORT_TEXT_MAX_LENGTH),
      phone: trimTo(phone, SHORT_TEXT_MAX_LENGTH),
      email: trimTo(email, SHORT_TEXT_MAX_LENGTH),
    });
  }

  // Licenses -> client records (`recordKind: 'license'`).
  if (isGoogle) {
    emitGoogleLicenses(planner, collected.licenses, stamp);
  } else {
    emitM365Licenses(planner, collected.licenses, stamp);
  }

  // Domains -> client records (`recordKind: 'domain'`).
  for (const domain of collected.domains) {
    const name =
      str(domain, 'domainName').trim() ||
      str(domain, 'id').trim() ||
      pickLooseField(domain, 'domain name', 'domain', 'name');
    if (name === '') {
      continue;
    }
    const verified =
      domain['isVerified'] === true ||
      domain['verified'] === true ||
      pickLooseField(domain, 'verified', 'is verified', 'status').toLowerCase() === 'true' ||
      pickLooseField(domain, 'status').toLowerCase() === 'verified';
    const primary =
      domain['isDefault'] === true ||
      domain['isPrimary'] === true ||
      pickLooseField(domain, 'primary', 'default').toLowerCase() === 'true';
    const authType = str(domain, 'authenticationType').trim();
    const notes = [
      stamp,
      verified ? 'Verified' : 'Unverified',
      primary ? 'Primary' : '',
      authType === '' ? '' : `Auth: ${authType}`,
    ]
      .filter((part) => part !== '')
      .join(' · ');
    planner.rows.push({
      kind: 'record',
      parent: '',
      recordKind: 'domain',
      name: trimTo(name, NAME_MAX_LENGTH),
      identifier: trimTo(name, SHORT_TEXT_MAX_LENGTH),
      expiresOn: exportDate(pickLooseField(domain, 'expires on', 'expiration date')),
      renewalNotes: trimTo(notes, NOTE_MAX_LENGTH),
    });
  }

  // Devices -> unplaced items under IMPORT_UNPLACED_PROPERTY_NAME.
  for (const [index, device] of collected.devices.entries()) {
    const serial = trimTo(
      str(device, 'serialNumber').trim() || pickLooseField(device, 'serial number', 'serial'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const model = trimTo(
      str(device, 'model').trim() || pickLooseField(device, 'model'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const name =
      str(device, 'deviceName').trim() ||
      str(device, 'displayName').trim() ||
      str(device, 'annotatedAssetId').trim() ||
      pickLooseField(device, 'device name', 'display name', 'annotated asset id', 'name') ||
      (serial === '' ? model : serial);
    if (name === '') {
      collected.warnings.push('Skipped a device row with no name, serial, or model');
      continue;
    }
    const make = trimTo(
      str(device, 'manufacturer').trim() ||
        pickLooseField(device, 'manufacturer', 'make') ||
        (isGoogle && str(device, 'osVersion').trim() !== '' && str(device, 'deviceId') !== ''
          ? 'Google'
          : ''),
      SHORT_TEXT_MAX_LENGTH,
    );
    const os =
      str(device, 'operatingSystem').trim() || pickLooseField(device, 'operating system', 'os');
    const osVer =
      str(device, 'osVersion').trim() ||
      str(device, 'operatingSystemVersion').trim() ||
      pickLooseField(device, 'os version', 'operating system version');
    const firmware = trimTo(
      [os, osVer].filter((part) => part !== '').join(' '),
      SHORT_TEXT_MAX_LENGTH,
    );
    const networks = looseList(device['lastKnownNetwork']);
    const rawIp = stripCidr(
      str(networks[0], 'ipAddress').trim() || pickLooseField(device, 'ip address', 'lan ip'),
    );
    const ipAddress = isIpAddress(rawIp) ? rawIp : '';
    const macs = collectDeviceMacs([
      [
        'Wi-Fi',
        str(device, 'wiFiMacAddress') ||
          str(device, 'wifiMacAddress') ||
          str(device, 'macAddress') ||
          pickLooseField(device, 'wifi mac address', 'mac address'),
      ],
      [
        'Ethernet',
        str(device, 'ethernetMacAddress') || pickLooseField(device, 'ethernet mac address'),
      ],
    ]);
    const ref = refOf(
      'cloud',
      'dev',
      str(device, 'id') || str(device, 'deviceId') || String(index),
    );
    const propertyRef = planner.unplacedProperty();
    planner.rows.push({
      kind: 'item',
      ref,
      parent: propertyRef,
      type: guessType([os, model, make, name, isGoogle ? 'laptop' : 'computer']),
      name: trimTo(name, NAME_MAX_LENGTH),
      make,
      model,
      serial,
      ipAddress,
      macAddress: macs.primary,
      ...(macs.extra.length > 0 ? { extraMacs: [...macs.extra] } : {}),
      firmware,
    });
    planner.note(ref, [
      ['Snapshot', stamp],
      [
        'Assigned user',
        str(device, 'userPrincipalName') ||
          str(device, 'annotatedUser') ||
          str(device, 'email') ||
          pickLooseField(device, 'primary user', 'user principal name', 'annotated user'),
      ],
      [
        'Compliance',
        str(device, 'complianceState') ||
          str(device, 'status') ||
          pickLooseField(device, 'compliance', 'status'),
      ],
      [
        'Location',
        str(device, 'annotatedLocation') ||
          pickLooseField(device, 'annotated location', 'location'),
      ],
    ]);
  }

  return {
    source: options.source,
    fileName: options.fileName,
    asOf: options.asOf,
    rows: planner.rows,
    files: [],
    warnings: collected.warnings,
    refused: collected.refused,
  };
}
