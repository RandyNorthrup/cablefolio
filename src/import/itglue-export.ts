// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { htmlToArticleBody } from '../../shared/article-import.ts';
import { IMPORT_UNPLACED_PROPERTY_NAME } from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { formatMac, isIpAddress } from '../../shared/network.ts';
import { cellOf, csvTable, decodeText, keyedRows } from './csv.ts';
import { guessType } from './mapping.ts';
import { type MigrationPlan, type PlanFile, PlanRows, refOf } from './migration.ts';
import { readItGluePasswords } from './passwords.ts';
import type { RecordKind } from '../../shared/schemas/record.ts';
import type { ZipArchive, ZipEntryInfo } from '../../shared/zip.ts';

// The IT Glue account export: the ZIP an administrator downloads from Account ›
// Export Data. Its layout is IT Glue's own description of it, checked against
// the migration scripts that read real exports (Hudu's ITGlue-Hudu-Migration):
// a CSV per kind at the top — organizations, locations, contacts,
// configurations, passwords (when exported with them), domains, SSL
// certificates, documents — one more CSV per flexible asset type, each
// document's HTML (with its images) in a `Documents` folder named
// `DOC-<organization id>-<document id> <name>`, and the files attached to any
// record under `attachments/<kind>/<record id>/`. A child row names its
// organization, location, or contact by name, as IT Glue's own import does; a
// password names the record it belongs to by kind and id.
//
// Every organization becomes a client (one the map already has by that name
// is that client), every location a property, every contact a contact,
// every configuration a device in its location's property — not yet placed
// in a room, since IT Glue does not know rooms — and every password a sealed
// vault entry related to its configuration. A document becomes an article,
// its HTML turned into the article's text (shared/article-import.ts), and an
// attachment a file on the record it hung off. A flexible asset whose type
// is an SSL certificate, a domain, a license, or a contract becomes an
// expiring record; any other becomes an article listing its fields, so no
// fact the export holds is dropped. Facts with no field of their own (an
// organization's quick notes, a configuration's notes) become notes.

/** The CSVs IT Glue writes for its core kinds; any other top-level CSV is a flexible asset type. */
const CORE_FILES = new Set([
  'organizations.csv',
  'locations.csv',
  'contacts.csv',
  'configurations.csv',
  'passwords.csv',
  'domains.csv',
  'ssl-certificates.csv',
  'ssl_certificates.csv',
  'documents.csv',
]);

/** A flexible asset type that is an expiring record, by the words in its name. */
const RECORD_TYPES: readonly (readonly [RecordKind, RegExp])[] = [
  ['ssl_certificate', /\b(?:ssl|tls|certificate)/iu],
  ['domain', /\bdomain/iu],
  ['licence', /\blicen[cs]/iu],
  ['contract', /\b(?:contract|agreement|warranty)/iu],
];

/** Columns of a flexible asset that hold its expiry, in the order they are tried. */
const EXPIRY_COLUMNS = [
  'expires',
  'expiry',
  'expiration',
  'expiration date',
  'expires on',
  'valid until',
  'renewal date',
  'end date',
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const PAD = 2;

/** A date as YYYY-MM-DD from the forms the export writes (2026-03-01, 2026-03-01T00:00:00Z, 3/1/2026); '' otherwise. */
export function exportDate(text: string): string {
  const trimmed = text.trim();
  if (ISO_DATE.test(trimmed)) {
    return trimmed.slice(0, 'YYYY-MM-DD'.length);
  }
  const us = US_DATE.exec(trimmed);
  return us === null
    ? ''
    : `${us[3] ?? ''}-${(us[1] ?? '').padStart(PAD, '0')}-${(us[2] ?? '').padStart(PAD, '0')}`;
}

/** An archive entry's text, or null when the export does not have it. */
async function entryText(archive: ZipArchive, entry: ZipEntryInfo | null): Promise<string | null> {
  return entry === null ? null : decodeText(await archive.read(entry)).text;
}

/** The top-level CSVs of the export, by base name, whatever folder the archive wrapped them in. */
function topCsvs(archive: ZipArchive): ZipEntryInfo[] {
  return archive.entries.filter((entry) => {
    const parts = entry.name.toLowerCase().split('/');
    const file = parts.at(-1) ?? '';
    const depth = parts.length;
    // At the top, or under one folder the export was zipped from.
    const top =
      depth === 1 || (depth === 2 && !['documents', 'attachments'].includes(parts[0] ?? ''));
    return top && file.endsWith('.csv');
  });
}

function baseName(entry: ZipEntryInfo): string {
  return (entry.name.split('/').at(-1) ?? entry.name).toLowerCase();
}

/** The rows a plan is built from, with the refs each kind is known by. */
class Builder extends PlanRows {
  readonly files: PlanFile[] = [];
  readonly warnings: string[] = [];
  /** Organization name (folded) → its ref; location by organization and name → its ref. */
  readonly orgs = new Map<string, string>();
  readonly orgById = new Map<string, string>();
  readonly locations = new Map<string, string>();
  readonly configurations = new Set<string>();
  /** `<attachment folder>:<record id>` → the ref of the record its files go on. */
  readonly owners = new Map<string, string>();

  org(name: string): string | null {
    return this.orgs.get(name.trim().toLowerCase()) ?? null;
  }

  location(orgRef: string, name: string): string | null {
    return this.locations.get(`${orgRef}|${name.trim().toLowerCase()}`) ?? null;
  }

  /** The property an organization's devices with no location are filed in, made when first needed. */
  unplacedFor(orgRef: string): string {
    return this.once(refOf(orgRef, 'unplaced'), (ref) => ({
      kind: 'property',
      ref,
      parent: orgRef,
      name: IMPORT_UNPLACED_PROPERTY_NAME,
    }));
  }
}

function readOrganizations(build: Builder, text: string): void {
  for (const record of keyedRows(csvTable(text))) {
    const name = cellOf(record, 'name').trim();
    if (name === '') {
      continue;
    }
    const id = cellOf(record, 'id').trim();
    const ref = refOf('itglue', 'organization', id === '' ? name.toLowerCase() : id);
    build.rows.push({ kind: 'client', ref, name });
    build.orgs.set(name.toLowerCase(), ref);
    if (id !== '') {
      build.orgById.set(id, ref);
      build.owners.set(`organizations:${id}`, ref);
    }
    build.note(ref, [
      ['Organization type', cellOf(record, 'organization type')],
      ['Status', cellOf(record, 'organization status')],
      ['Short name', cellOf(record, 'short name')],
      ['Description', cellOf(record, 'description')],
      ['Quick notes', cellOf(record, 'quick notes')],
      ['Alert', cellOf(record, 'alert')],
    ]);
  }
}

function readLocations(build: Builder, text: string): void {
  for (const record of keyedRows(csvTable(text))) {
    const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
    const name = cellOf(record, 'name').trim();
    if (orgRef === null || name === '') {
      build.warnings.push(
        `The location "${name}" names no organization in the export, so it was left out`,
      );
      continue;
    }
    const id = cellOf(record, 'id').trim();
    const ref = refOf('itglue', 'location', id === '' ? `${orgRef}:${name.toLowerCase()}` : id);
    build.rows.push({
      kind: 'property',
      ref,
      parent: orgRef,
      name,
      addressLine1: cellOf(record, 'address 1'),
      addressLine2: cellOf(record, 'address 2'),
      city: cellOf(record, 'city'),
      region: cellOf(record, 'region', 'region name'),
      postalCode: cellOf(record, 'postal code'),
    });
    build.locations.set(`${orgRef}|${name.toLowerCase()}`, ref);
    if (id !== '') {
      build.owners.set(`locations:${id}`, ref);
    }
    build.note(ref, [
      ['Country', cellOf(record, 'country', 'country name')],
      ['Phone', cellOf(record, 'phone')],
      ['Fax', cellOf(record, 'fax')],
      ['Notes', cellOf(record, 'notes')],
    ]);
  }
}

/** A contact's email and phone: the primary columns, else the first of IT Glue's JSON list of items. */
function contactItems(record: ReadonlyMap<string, string>): { email: string; phone: string } {
  let email = cellOf(record, 'primary email', 'email', 'emails');
  let phone = cellOf(record, 'primary phone', 'phone', 'phones');
  const items = cellOf(record, 'additional contact items', 'contact emails', 'contact phones');
  if ((email === '' || phone === '') && items.trim().startsWith('[')) {
    try {
      const list: unknown = JSON.parse(items);
      for (const item of Array.isArray(list) ? list : []) {
        if (typeof item !== 'object' || item === null) {
          continue;
        }
        const value = (key: string) => {
          const found = (item as Record<string, unknown>)[key];
          return typeof found === 'string' ? found : '';
        };
        email ||= value('email');
        phone ||= value('phone');
        const type = value('type').toLowerCase();
        if (email === '' && type.includes('email')) {
          email = value('value');
        }
        if (phone === '' && type.includes('phone')) {
          phone = value('value');
        }
      }
    } catch {
      // A cell that is not the JSON IT Glue writes is kept in the notes below.
    }
  }
  return {
    email: email.split(',', 1)[0]?.trim() ?? '',
    phone: phone.split(',', 1)[0]?.trim() ?? '',
  };
}

function readContacts(build: Builder, text: string): void {
  for (const record of keyedRows(csvTable(text))) {
    const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
    const name =
      [cellOf(record, 'first name'), cellOf(record, 'last name')]
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .join(' ') || cellOf(record, 'name').trim();
    if (orgRef === null || name === '') {
      continue;
    }
    const parent = build.location(orgRef, cellOf(record, 'location', 'location name')) ?? orgRef;
    const contactId = cellOf(record, 'id').trim();
    if (contactId !== '') {
      build.owners.set(`contacts:${contactId}`, parent);
    }
    const { email, phone } = contactItems(record);
    build.rows.push({
      kind: 'contact',
      parent,
      name,
      role: cellOf(record, 'title') || cellOf(record, 'contact type', 'contact type name'),
      // A malformed address in the export would refuse the row; it is kept in the note instead.
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : '',
      phone,
    });
    build.note(parent, [
      [`${name}: notes`, cellOf(record, 'notes')],
      [`${name}: email`, /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? '' : email],
    ]);
  }
}

function readConfigurations(build: Builder, text: string): void {
  for (const record of keyedRows(csvTable(text))) {
    const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
    const name = cellOf(record, 'name').trim() || cellOf(record, 'hostname').trim();
    if (orgRef === null) {
      continue;
    }
    const parent =
      build.location(orgRef, cellOf(record, 'location', 'location name')) ??
      build.unplacedFor(orgRef);
    const id = cellOf(record, 'id').trim();
    const ref = id === '' ? '' : refOf('itglue', 'configuration', id);
    const mac = formatMac(cellOf(record, 'mac address')) ?? '';
    const ip = cellOf(record, 'primary ip').trim();
    const kind = cellOf(record, 'configuration type', 'configuration type name');
    const make = cellOf(record, 'manufacturer', 'manufacturer name');
    const model = cellOf(record, 'model', 'model name');
    build.rows.push({
      kind: 'item',
      ref,
      parent,
      type: guessType([kind, model, make, name]),
      name,
      make,
      model,
      serial: cellOf(record, 'serial number'),
      ipAddress: isIpAddress(ip) ? ip : '',
      macAddress: mac,
      firmware: cellOf(record, 'operating system', 'operating system name'),
      warrantyEnds: exportDate(cellOf(record, 'warranty expires at')) || null,
      extras: [
        ['Hostname', cellOf(record, 'hostname')],
        ['Asset tag', cellOf(record, 'asset tag')],
        ['IT Glue type', kind],
        ['Status', cellOf(record, 'configuration status', 'configuration status name')],
        ['Default gateway', cellOf(record, 'default gateway')],
        ['Installed by', cellOf(record, 'installed by')],
        ['Purchased by', cellOf(record, 'purchased by')],
        ['Purchased', cellOf(record, 'purchased at')],
        ['Primary IP', isIpAddress(ip) ? '' : ip],
      ]
        .filter(([, value]) => (value ?? '').trim() !== '')
        .map(([key = '', value = '']) => ({ key, value: value.trim() })),
    });
    if (ref !== '') {
      build.configurations.add(id);
      build.owners.set(`configurations:${id}`, ref);
    }
    build.note(ref === '' ? parent : ref, [
      ['Notes', cellOf(record, 'notes')],
      ['Operating system notes', cellOf(record, 'operating system notes')],
      ['Interfaces', cellOf(record, 'configuration interfaces')],
    ]);
  }
}

function readPasswords(build: Builder, text: string): void {
  const file = readItGluePasswords(text);
  for (const skip of file.skipped) {
    build.warnings.push(`Password row ${String(skip.row)} (${skip.label}): ${skip.reason}`);
  }
  for (const entry of file.entries) {
    const orgRef = build.org(entry.client);
    if (orgRef === null) {
      build.warnings.push(
        `The password "${entry.label}" names no organization in the export, so it was left out`,
      );
      continue;
    }
    const linkId = entry.link.split(':').at(-1) ?? '';
    build.rows.push({
      kind: 'vault',
      parent: orgRef,
      label: entry.label,
      category: entry.category,
      username: entry.username,
      password: entry.password,
      totpSeed: entry.totpSeed,
      notes: entry.notes,
      link: entry.link !== '' && build.configurations.has(linkId) ? entry.link : '',
    });
  }
}

function readExpiring(build: Builder, text: string, kind: RecordKind): void {
  for (const record of keyedRows(csvTable(text))) {
    const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
    const name = cellOf(record, 'name', 'common name', 'domain', 'title').trim();
    if (orgRef === null || name === '') {
      continue;
    }
    build.rows.push({
      kind: 'record',
      parent: orgRef,
      recordKind: kind,
      name,
      identifier: cellOf(record, 'serial number', 'fingerprint', 'id'),
      expiresOn: exportDate(
        cellOf(record, 'expires on', 'valid until', 'expiration date', 'expires at', 'expiry'),
      ),
      renewalNotes: [
        cellOf(record, 'registrar name', 'registrar') === ''
          ? ''
          : `Registrar: ${cellOf(record, 'registrar name', 'registrar')}`,
        cellOf(record, 'issued by') === '' ? '' : `Issued by: ${cellOf(record, 'issued by')}`,
        cellOf(record, 'notes'),
      ]
        .filter((line) => line !== '')
        .join('\n'),
    });
  }
}

/** A flexible asset type's CSV: expiring records where the type is one, articles listing fields otherwise. */
function readFlexibleAssets(build: Builder, entry: ZipEntryInfo, text: string): void {
  const typeName = baseName(entry)
    .replace(/\.csv$/u, '')
    .replaceAll(/[-_]+/gu, ' ')
    .trim();
  const recordKind = RECORD_TYPES.find(([, words]) => words.test(typeName))?.[0];
  const table = csvTable(text);
  const headers = table.headers;
  for (const cells of table.rows) {
    const record = new Map(
      headers.map((header, index) => [foldHeader(header), cells[index] ?? '']),
    );
    const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
    if (orgRef === null) {
      continue;
    }
    // The asset's name column, else its first filled column, else the type itself.
    const firstFilled = headers
      .map((header, index) => [foldHeader(header), cells[index] ?? ''] as const)
      .find(
        ([key, value]) =>
          !['id', 'organization', 'organization name'].includes(key) && value.trim() !== '',
      )?.[1];
    const named = cellOf(record, 'name', 'title', 'domain', 'common name');
    const name = named === '' ? (firstFilled ?? typeName) : named;
    const fields = headers
      .map((header, index) => [header, cells[index] ?? ''] as const)
      .filter(
        ([header, value]) =>
          !['id', 'organization'].includes(foldHeader(header)) && value.trim() !== '',
      );
    if (recordKind === undefined) {
      build.rows.push({
        kind: 'article',
        parent: orgRef,
        title: `${typeName}: ${name.trim()}`,
        body: `${fields.map(([header, value]) => `- **${header}:** ${value.trim().replaceAll(/\s*\n\s*/gu, ' ')}`).join('\n')}\n`,
        folder: typeName,
      });
    } else {
      build.rows.push({
        kind: 'record',
        parent: orgRef,
        recordKind,
        name: name.trim(),
        identifier: '',
        expiresOn: exportDate(cellOf(record, ...EXPIRY_COLUMNS)),
        renewalNotes: fields.map(([header, value]) => `${header}: ${value.trim()}`).join('\n'),
      });
    }
  }
}

/** The parts of an attachment's path after the `attachments` folder: kind, record id, file. */
const ATTACHMENT_DEPTH = 3;

/** A document's folder name: `DOC-<organization id>-<document id> <name>`. */
const DOCUMENT_FOLDER = /^doc-(\d+)-(\d+)\s*(.*)$/iu;

/** Every document's HTML and the other files in its folder, read from the `Documents` tree. */
async function readDocuments(
  build: Builder,
  archive: ZipArchive,
  withFiles: boolean,
): Promise<void> {
  const folders = new Map<
    string,
    {
      orgId: string;
      docId: string;
      name: string;
      folder: string;
      html: ZipEntryInfo[];
      other: ZipEntryInfo[];
    }
  >();
  for (const entry of archive.entries) {
    const parts = entry.name.split('/');
    const top = parts.findIndex((part) => part.toLowerCase() === 'documents');
    if (top === -1) {
      continue;
    }
    const docAt = parts.findIndex((part, index) => index > top && DOCUMENT_FOLDER.test(part));
    if (docAt === -1 || docAt === parts.length - 1) {
      continue;
    }
    const match = DOCUMENT_FOLDER.exec(parts[docAt] ?? '');
    const key = parts.slice(0, docAt + 1).join('/');
    const known = folders.get(key) ?? {
      orgId: match?.[1] ?? '',
      docId: match?.[2] ?? '',
      name: (match?.[3] ?? '').trim(),
      // The folders between the organization's folder and the document's are its folder in IT Glue.
      folder: parts.slice(top + 2, docAt).join(' / '),
      html: [],
      other: [],
    };
    (entry.name.toLowerCase().endsWith('.html') || entry.name.toLowerCase().endsWith('.htm')
      ? known.html
      : known.other
    ).push(entry);
    folders.set(key, known);
  }
  for (const document of folders.values()) {
    const orgRef = build.orgById.get(document.orgId);
    if (orgRef === undefined) {
      build.warnings.push(
        `The document "${document.name}" names no organization in the export, so it was left out`,
      );
      continue;
    }
    build.owners.set(`documents:${document.docId}`, orgRef);
    const pages = await Promise.all(
      document.html.map(async (entry) => (await entryText(archive, entry)) ?? ''),
    );
    const { body, note } = htmlToArticleBody(pages.join('\n'));
    build.rows.push({
      kind: 'article',
      parent: orgRef,
      title: document.name === '' ? 'Untitled document' : document.name,
      body,
      folder: document.folder,
    });
    if (note !== '') {
      build.warnings.push(`${document.name}: ${note}`);
    }
    if (withFiles) {
      for (const entry of document.other) {
        build.files.push(planFile(archive, entry, orgRef));
      }
    }
  }
}

function planFile(archive: ZipArchive, entry: ZipEntryInfo, parent: string): PlanFile {
  return {
    parent,
    name: entry.name.split('/').at(-1) ?? entry.name,
    size: entry.size,
    read: async () => await archive.read(entry),
  };
}

/** `attachments/<kind>/<record id>/…`: each file on its record, or on the organization when the record is not a node. */
function readAttachments(build: Builder, archive: ZipArchive): void {
  for (const entry of archive.entries) {
    const parts = entry.name.split('/');
    const at = parts.findIndex((part) => part.toLowerCase() === 'attachments');
    // attachments / <kind> / <record id> / <file>: at least three parts after the folder.
    if (at === -1 || parts.length <= at + ATTACHMENT_DEPTH) {
      continue;
    }
    const parent = build.owners.get(
      `${(parts[at + 1] ?? '').toLowerCase()}:${parts[at + 2] ?? ''}`,
    );
    if (parent === undefined) {
      build.warnings.push(
        `The file ${entry.name} belongs to a record the plan does not hold, so it was left out`,
      );
      continue;
    }
    build.files.push(planFile(archive, entry, parent));
  }
}

export interface ItGlueOptions {
  readonly fileName: string;
  readonly asOf: string;
  /** Send the documents' images and the attached files too. */
  readonly withFiles: boolean;
}

/**
 * The plan for an IT Glue account export: every row in the order the Worker
 * must meet them, and the files after. Throws in words when the archive is
 * not an IT Glue export at all.
 */
export async function itGluePlan(
  archive: ZipArchive,
  options: ItGlueOptions,
): Promise<MigrationPlan> {
  const csvs = topCsvs(archive);
  const named = (file: string) => csvs.find((entry) => baseName(entry) === file) ?? null;
  const organizations = await entryText(archive, named('organizations.csv'));
  if (organizations === null) {
    throw new Error('This archive has no organizations.csv, so it is not an IT Glue export');
  }
  const build = new Builder();
  readOrganizations(build, organizations);
  const read = async (file: string, reader: (text: string) => void) => {
    const text = await entryText(archive, named(file));
    if (text !== null) {
      reader(text);
    }
  };
  await read('locations.csv', (text) => {
    readLocations(build, text);
  });
  await read('contacts.csv', (text) => {
    readContacts(build, text);
  });
  await read('configurations.csv', (text) => {
    readConfigurations(build, text);
  });
  await read('passwords.csv', (text) => {
    readPasswords(build, text);
  });
  if (named('passwords.csv') === null) {
    build.warnings.push('The export has no passwords.csv: it was made without “Include passwords”');
  }
  await read('domains.csv', (text) => {
    readExpiring(build, text, 'domain');
  });
  for (const file of ['ssl-certificates.csv', 'ssl_certificates.csv']) {
    await read(file, (text) => {
      readExpiring(build, text, 'ssl_certificate');
    });
  }
  // Flexible assets: every other top-level CSV is one type; its rows' ids place their files.
  for (const entry of csvs.filter((candidate) => !CORE_FILES.has(baseName(candidate)))) {
    const text = await entryText(archive, entry);
    if (text === null) {
      continue;
    }
    readFlexibleAssets(build, entry, text);
    const slug = baseName(entry).replace(/\.csv$/u, '');
    for (const record of keyedRows(csvTable(text))) {
      const orgRef = build.org(cellOf(record, 'organization', 'organization name'));
      if (orgRef !== null) {
        build.owners.set(`${slug}:${cellOf(record, 'id')}`, orgRef);
      }
    }
  }
  await readDocuments(build, archive, options.withFiles);
  if (options.withFiles) {
    readAttachments(build, archive);
  }
  return {
    source: 'itglue-export',
    fileName: options.fileName,
    asOf: options.asOf,
    rows: build.rows,
    files: build.files,
    warnings: build.warnings,
    refused: archive.refused,
  };
}
