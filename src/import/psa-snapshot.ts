// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  IMPORT_UNPLACED_PROPERTY_NAME,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { formatMac, isIpAddress } from '../../shared/network.ts';
import { csvTable, keyedRows } from './csv.ts';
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
import type { PsaSource } from '../../shared/schemas/import-batch.ts';
import type { ZipRefusal } from '../../shared/zip.ts';

// HaloPSA and Syncro snapshot importer: reads exported REST JSON bundles,
// per-endpoint JSON files, CSV exports, or ZIP archives into account-wide V1
// review rows (clients, properties/sites, contacts, assets/devices, and ticket
// snapshot notes labeled "as of <date>").

export interface PsaSnapshotOptions {
  readonly source: PsaSource;
  readonly fileName: string;
  readonly asOf: string;
}

type PsaBucket = 'clients' | 'sites' | 'contacts' | 'assets' | 'tickets';

interface PsaCollected {
  readonly clients: Loose[];
  readonly sites: Loose[];
  readonly contacts: Loose[];
  readonly assets: Loose[];
  readonly tickets: Loose[];
  readonly warnings: string[];
  readonly refused: ZipRefusal[];
}

const DEFAULT_CLIENT = 'PSA import';

function classifyPsaName(fileName: string): PsaBucket | null {
  const leaf = (fileName.split(/[\\/]/u).at(-1) ?? fileName).toLowerCase();
  if (leaf.includes('client') || leaf.includes('customer') || leaf.includes('compan')) {
    return 'clients';
  }
  if (leaf.includes('site') || leaf.includes('location')) {
    return 'sites';
  }
  if (leaf.includes('contact') || leaf.includes('user')) {
    return 'contacts';
  }
  if (leaf.includes('asset') || leaf.includes('device')) {
    return 'assets';
  }
  if (leaf.includes('ticket')) {
    return 'tickets';
  }
  return null;
}

function readPsaJson(into: PsaCollected, fileName: string, text: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    into.warnings.push(`${fileName} is not valid JSON, so it was left out`);
    return;
  }
  if (Array.isArray(parsed)) {
    const bucket = classifyPsaName(fileName);
    if (bucket === null) {
      into.warnings.push(`${fileName} is a JSON list whose PSA table could not be guessed`);
      return;
    }
    into[bucket].push(...looseList(parsed));
    return;
  }
  if (!isLoose(parsed)) {
    into.warnings.push(`${fileName} is not a valid PSA JSON export`);
    return;
  }
  const keyMap: readonly (readonly [string, PsaBucket])[] = [
    ['clients', 'clients'],
    ['customers', 'clients'],
    ['sites', 'sites'],
    ['users', 'contacts'],
    ['contacts', 'contacts'],
    ['assets', 'assets'],
    ['customer_assets', 'assets'],
    ['tickets', 'tickets'],
  ];
  let matched = false;
  for (const [key, bucket] of keyMap) {
    if (Array.isArray(parsed[key])) {
      into[bucket].push(...looseList(parsed[key]));
      matched = true;
    }
  }
  if (!matched) {
    into.warnings.push(`${fileName} holds no recognized HaloPSA or Syncro resource keys`);
  }
}

function readPsaCsv(into: PsaCollected, fileName: string, text: string): void {
  const table = csvTable(text);
  const folded = new Set(table.headers.map((header) => foldHeader(header)));
  const bucket =
    classifyPsaName(fileName) ??
    (folded.has('subject') || folded.has('summary')
      ? 'tickets'
      : folded.has('asset serial') || folded.has('inventory number')
        ? 'assets'
        : folded.has('business name')
          ? 'clients'
          : null);
  if (bucket === null) {
    into.warnings.push(`${fileName} does not match a HaloPSA or Syncro table name`);
    return;
  }
  for (const row of keyedRows(table)) {
    into[bucket].push(csvRowToLoose(row));
  }
}

class PsaPlanner extends PlanRows {
  readonly clientRefs = new Map<string, string>();
  readonly siteRefs = new Map<string, string>();
  readonly defaultSiteByClient = new Map<string, string>();

  ensureClient(idKey: string, name: string): string {
    const byId = idKey === '' ? undefined : this.clientRefs.get(`id:${idKey}`);
    if (byId !== undefined) {
      return byId;
    }
    const clean = trimTo(name.trim() || DEFAULT_CLIENT, NAME_MAX_LENGTH);
    const nameKey = `name:${clean.toLowerCase()}`;
    const byName = this.clientRefs.get(nameKey);
    if (byName !== undefined) {
      if (idKey !== '') {
        this.clientRefs.set(`id:${idKey}`, byName);
      }
      return byName;
    }
    const ref = refOf('psa', 'client', idKey === '' ? clean.toLowerCase() : idKey);
    this.once(ref, (made) => ({ kind: 'client', ref: made, name: clean }));
    if (idKey !== '') {
      this.clientRefs.set(`id:${idKey}`, ref);
    }
    this.clientRefs.set(nameKey, ref);
    return ref;
  }

  ensureSite(siteId: string, siteName: string, clientRef: string): string {
    const byId = siteId === '' ? undefined : this.siteRefs.get(`id:${siteId}`);
    if (byId !== undefined) {
      return byId;
    }
    if (siteName.trim() === '') {
      const existing = this.defaultSiteByClient.get(clientRef);
      if (existing !== undefined) {
        return existing;
      }
      const fallback = refOf('psa', 'unplaced', clientRef);
      this.once(fallback, (made) => ({
        kind: 'property',
        ref: made,
        parent: clientRef,
        name: IMPORT_UNPLACED_PROPERTY_NAME,
      }));
      this.defaultSiteByClient.set(clientRef, fallback);
      return fallback;
    }
    const clean = trimTo(siteName.trim(), NAME_MAX_LENGTH);
    const key = `site:${clientRef}:${clean.toLowerCase()}`;
    const existing = this.siteRefs.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const ref = refOf(
      'psa',
      'site',
      siteId === '' ? `${clientRef}:${clean.toLowerCase()}` : siteId,
    );
    this.once(ref, (made) => ({ kind: 'property', ref: made, parent: clientRef, name: clean }));
    if (siteId !== '') {
      this.siteRefs.set(`id:${siteId}`, ref);
    }
    this.siteRefs.set(key, ref);
    return ref;
  }
}

/**
 * Convert HaloPSA or Syncro exported JSON/CSV/ZIP snapshots into a reviewable
 * V1 migration plan labeled with `asOf`.
 */
export async function psaSnapshotPlan(
  files: readonly ExportFile[],
  options: PsaSnapshotOptions,
): Promise<MigrationPlan> {
  const collected: PsaCollected = {
    clients: [],
    sites: [],
    contacts: [],
    assets: [],
    tickets: [],
    warnings: [],
    refused: [],
  };
  await walkExportFiles(files, {
    refused: collected.refused,
    onCsv: (name, text) => {
      readPsaCsv(collected, name, text);
    },
    onJson: (name, text) => {
      readPsaJson(collected, name, text);
    },
    onOther: (name) => {
      collected.warnings.push(`${name} is not a JSON, CSV, or ZIP file, so it was left out`);
    },
  });

  const isSyncro = options.source === 'syncro-snapshot';
  const label = isSyncro ? 'Syncro' : 'HaloPSA';
  const stamp = `${label} snapshot as of ${options.asOf}`;
  const planner = new PsaPlanner();

  for (const row of collected.clients) {
    const name =
      str(row, 'business_name').trim() ||
      str(row, 'name').trim() ||
      str(row, 'business_and_full_name').trim() ||
      pickLooseField(row, 'business name', 'client name', 'customer name', 'name');
    if (name === '') {
      collected.warnings.push(`Skipped a ${label} client row with no name`);
      continue;
    }
    const id = str(row, 'id').trim() || pickLooseField(row, 'id');
    const clientRef = planner.ensureClient(id, name);
    // Syncro stores primary site address directly on the customer record.
    const addr1 = str(row, 'address').trim() || pickLooseField(row, 'address', 'address 1');
    const city = str(row, 'city').trim() || pickLooseField(row, 'city');
    if (addr1 !== '' || city !== '') {
      const siteRef = refOf('psa', 'main-site', clientRef);
      planner.rows.push({
        kind: 'property',
        ref: siteRef,
        parent: clientRef,
        name: trimTo(`${name} — Main site`, NAME_MAX_LENGTH),
        addressLine1: trimTo(addr1, SHORT_TEXT_MAX_LENGTH),
        addressLine2: trimTo(
          str(row, 'address_2') || pickLooseField(row, 'address 2'),
          SHORT_TEXT_MAX_LENGTH,
        ),
        city: trimTo(city, SHORT_TEXT_MAX_LENGTH),
        region: trimTo(
          str(row, 'state') || pickLooseField(row, 'state', 'region'),
          SHORT_TEXT_MAX_LENGTH,
        ),
        postalCode: trimTo(
          str(row, 'zip') || pickLooseField(row, 'zip', 'postal code'),
          SHORT_TEXT_MAX_LENGTH,
        ),
      });
      planner.defaultSiteByClient.set(clientRef, siteRef);
    }
    const primaryEmail = str(row, 'email').trim() || pickLooseField(row, 'email');
    const primaryPhone = str(row, 'phone').trim() || pickLooseField(row, 'phone');
    const fullName = str(row, 'fullname').trim() || pickLooseField(row, 'full name');
    if (isSyncro && fullName !== '' && (primaryEmail !== '' || primaryPhone !== '')) {
      planner.rows.push({
        kind: 'contact',
        parent: clientRef,
        name: trimTo(fullName, NAME_MAX_LENGTH),
        role: 'Primary contact',
        phone: trimTo(primaryPhone, SHORT_TEXT_MAX_LENGTH),
        email: trimTo(primaryEmail, SHORT_TEXT_MAX_LENGTH),
      });
    }
  }

  for (const site of collected.sites) {
    const name = str(site, 'name').trim() || pickLooseField(site, 'site name', 'name');
    if (name === '') {
      continue;
    }
    const clientId = str(site, 'client_id').trim() || pickLooseField(site, 'client id');
    const clientName =
      str(site, 'client_name').trim() || pickLooseField(site, 'client name', 'client');
    const clientRef = planner.ensureClient(clientId, clientName);
    const id = str(site, 'id').trim() || pickLooseField(site, 'id');
    const addr = child(site, 'delivery_address');
    const siteRef = refOf('psa', 'site', id === '' ? `${clientRef}:${name.toLowerCase()}` : id);
    planner.rows.push({
      kind: 'property',
      ref: siteRef,
      parent: clientRef,
      name: trimTo(name, NAME_MAX_LENGTH),
      addressLine1: trimTo(
        str(addr, 'line1') || pickLooseField(site, 'line1', 'address', 'address 1'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      addressLine2: trimTo(
        str(addr, 'line2') || pickLooseField(site, 'line2', 'address 2'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      city: trimTo(
        str(addr, 'line3') || str(addr, 'city') || pickLooseField(site, 'city'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      region: trimTo(
        str(addr, 'line4') || str(addr, 'state') || pickLooseField(site, 'state', 'region'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      postalCode: trimTo(
        str(addr, 'postcode') || pickLooseField(site, 'postcode', 'zip', 'postal code'),
        SHORT_TEXT_MAX_LENGTH,
      ),
    });
    if (id !== '') {
      planner.siteRefs.set(`id:${id}`, siteRef);
    }
    planner.siteRefs.set(`site:${clientRef}:${name.toLowerCase()}`, siteRef);
    if (!planner.defaultSiteByClient.has(clientRef)) {
      planner.defaultSiteByClient.set(clientRef, siteRef);
    }
  }

  for (const contact of collected.contacts) {
    const name =
      str(contact, 'name').trim() ||
      [str(contact, 'firstname').trim(), str(contact, 'surname').trim()]
        .filter((p) => p !== '')
        .join(' ') ||
      pickLooseField(contact, 'name', 'full name');
    if (name === '') {
      continue;
    }
    const clientId =
      str(contact, 'client_id').trim() ||
      str(contact, 'customer_id').trim() ||
      pickLooseField(contact, 'client id', 'customer id');
    const clientName =
      str(contact, 'client_name').trim() ||
      str(contact, 'customer_name').trim() ||
      pickLooseField(contact, 'client name', 'customer name', 'client', 'customer');
    const siteId = str(contact, 'site_id').trim() || pickLooseField(contact, 'site id');
    const clientRef = planner.ensureClient(clientId, clientName);
    const parent = (siteId === '' ? undefined : planner.siteRefs.get(`id:${siteId}`)) ?? clientRef;
    planner.rows.push({
      kind: 'contact',
      parent,
      name: trimTo(name, NAME_MAX_LENGTH),
      role: trimTo(
        str(contact, 'title') || pickLooseField(contact, 'title', 'role', 'job title'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      phone: trimTo(
        str(contact, 'phonenumber') ||
          str(contact, 'mobilenumber') ||
          str(contact, 'phone') ||
          str(contact, 'mobile') ||
          pickLooseField(contact, 'phone', 'phone number', 'mobile'),
        SHORT_TEXT_MAX_LENGTH,
      ),
      email: trimTo(
        str(contact, 'emailaddress') ||
          str(contact, 'email') ||
          pickLooseField(contact, 'email', 'email address'),
        SHORT_TEXT_MAX_LENGTH,
      ),
    });
  }

  for (const [index, asset] of collected.assets.entries()) {
    const props = child(asset, 'properties');
    const name =
      str(asset, 'name').trim() ||
      str(asset, 'key_field').trim() ||
      str(asset, 'inventory_number').trim() ||
      pickLooseField(asset, 'name', 'inventory number', 'asset name');
    if (name === '') {
      collected.warnings.push(`Skipped a ${label} asset with no name`);
      continue;
    }
    const clientId =
      str(asset, 'client_id').trim() ||
      str(asset, 'customer_id').trim() ||
      pickLooseField(asset, 'client id', 'customer id');
    const clientName =
      str(asset, 'client_name').trim() ||
      str(asset, 'customer_name').trim() ||
      pickLooseField(asset, 'client name', 'customer name', 'client', 'customer');
    const siteId = str(asset, 'site_id').trim() || pickLooseField(asset, 'site id');
    const siteName = str(asset, 'site_name').trim() || pickLooseField(asset, 'site name', 'site');
    const clientRef = planner.ensureClient(clientId, clientName);
    const siteRef = planner.ensureSite(siteId, siteName, clientRef);
    const assetType =
      str(asset, 'assettype_name').trim() ||
      str(asset, 'asset_type').trim() ||
      pickLooseField(asset, 'asset type', 'type');
    const make = trimTo(
      str(asset, 'manufacturer_name') ||
        str(asset, 'manufacturer') ||
        str(props, 'manufacturer') ||
        str(props, 'make') ||
        pickLooseField(asset, 'manufacturer', 'make'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const model = trimTo(
      str(asset, 'model') || str(props, 'model') || pickLooseField(asset, 'model'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const serial = trimTo(
      str(asset, 'asset_serial') ||
        str(asset, 'serial') ||
        str(asset, 'key_field2') ||
        str(props, 'serial') ||
        pickLooseField(asset, 'asset serial', 'serial number', 'serial'),
      SHORT_TEXT_MAX_LENGTH,
    );
    const rawIp = stripCidr(
      str(asset, 'ip_address') ||
        str(props, 'ip_address') ||
        str(props, 'ip') ||
        pickLooseField(asset, 'ip address', 'ip'),
    );
    const rawMac =
      str(asset, 'mac_address') ||
      str(props, 'mac_address') ||
      str(props, 'mac') ||
      pickLooseField(asset, 'mac address', 'mac');
    const ref = refOf('psa', 'asset', str(asset, 'id') || String(index));
    planner.rows.push({
      kind: 'item',
      ref,
      parent: siteRef,
      type: guessType([assetType, model, make, name]),
      name: trimTo(name, NAME_MAX_LENGTH),
      make,
      model,
      serial,
      ipAddress: isIpAddress(rawIp) ? rawIp : '',
      macAddress: rawMac === '' ? '' : (formatMac(rawMac) ?? ''),
      firmware: '',
    });
    planner.note(ref, [
      ['Snapshot', stamp],
      [
        'PSA tag',
        str(asset, 'inventory_number') || pickLooseField(asset, 'inventory number', 'asset tag'),
      ],
      ['Asset type', assetType],
      ['Notes', str(asset, 'notes') || pickLooseField(asset, 'notes')],
    ]);
  }

  // Group ticket references per site/client into concise snapshot notes labeled "as of".
  const ticketsByParent = new Map<string, string[]>();
  for (const ticket of collected.tickets) {
    const number =
      str(ticket, 'number').trim() ||
      str(ticket, 'id').trim() ||
      pickLooseField(ticket, 'number', 'ticket id', 'ticket number', 'id');
    const subject =
      str(ticket, 'summary').trim() ||
      str(ticket, 'subject').trim() ||
      pickLooseField(ticket, 'summary', 'subject', 'title');
    if (number === '' && subject === '') {
      continue;
    }
    const status =
      str(ticket, 'status_name').trim() ||
      str(ticket, 'status').trim() ||
      pickLooseField(ticket, 'status');
    const clientId =
      str(ticket, 'client_id').trim() ||
      str(ticket, 'customer_id').trim() ||
      pickLooseField(ticket, 'client id', 'customer id');
    const clientName =
      str(ticket, 'client_name').trim() ||
      str(ticket, 'customer_name').trim() ||
      str(ticket, 'customer_business_then_name').trim() ||
      pickLooseField(ticket, 'client name', 'customer name', 'client', 'customer');
    const siteId = str(ticket, 'site_id').trim() || pickLooseField(ticket, 'site id');
    const clientRef = planner.ensureClient(clientId, clientName);
    const parent = (siteId === '' ? undefined : planner.siteRefs.get(`id:${siteId}`)) ?? clientRef;
    const prefix = number === '' ? '' : `${isSyncro ? 'SYNC' : 'HALO'}-${number}`;
    const line = [prefix, subject, status === '' ? '' : `[${status}]`]
      .filter((part) => part !== '')
      .join(' — ');
    const list = ticketsByParent.get(parent) ?? [];
    list.push(line);
    ticketsByParent.set(parent, list);
  }
  for (const [parent, lines] of ticketsByParent.entries()) {
    planner.rows.push({
      kind: 'note',
      parent,
      text: trimTo(`${label} tickets (${stamp}):\n${lines.join('\n')}`, NOTE_MAX_LENGTH),
    });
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
