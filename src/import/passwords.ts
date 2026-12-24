// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CREDENTIAL_NOTES_MAX_LENGTH,
  SECRET_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  VAULT_LABEL_MAX_LENGTH,
} from '../../shared/constants.ts';
import { foldHeader } from '../../shared/import-origin.ts';
import { type PasswordSource } from '../../shared/schemas/import-batch.ts';
import { type VaultCategory } from '../../shared/schemas/vault.ts';
import { openZip, type ByteSource, ZipError } from '../../shared/zip.ts';
import { cellOf, csvTable, decodeText, keyedRows, parseCsv, type RawTable } from './csv.ts';
import { child, isLoose, type Loose, looseList, str } from './loose-json.ts';

// Password exports, read in the browser into one shape: a login's label,
// username, password, one-time-code seed, address, notes, the folder it was
// filed in, and — where the export says — the client and the device it belongs
// to. Nothing here is sent anywhere: the Worker seals each password the moment
// it arrives (worker/routes/import-kinds.ts), and this module never logs,
// stores, or shows one.
//
// Each format is read from its vendor's own description, checked against the
// importers that read real files (Bitwarden's, Proton Pass's, KeePassXC's)
// where the vendor leaves something unsaid; where a header's spelling varies
// between versions the columns are matched by folded name, never position,
// except in Keeper's CSV, which has no header row at all. A login the vault
// cannot hold as it is — a card, an identity, an encrypted export — is left
// out with the reason, never half-read. A one-time code the vault's generator
// would get wrong (eight digits, a sixty-second period, SHA-256) keeps its
// whole otpauth address in the sealed notes rather than producing wrong codes.

/** One login as every format reads into. */
export interface PasswordEntry {
  readonly label: string;
  readonly username: string;
  readonly password: string;
  /** A base32 seed the vault's generator reads, or ''. */
  readonly totpSeed: string;
  readonly url: string;
  readonly notes: string;
  /** The folder, collection, vault, or group the export filed it in; '' for none. */
  readonly folder: string;
  /** The client the export names (an IT Glue organization, a Passportal client); '' for none. */
  readonly client: string;
  /** The key of a device the export ties it to (an IT Glue configuration's id); '' for none. */
  readonly link: string;
  readonly category: VaultCategory;
  /** What the reading had to change, in words: a code moved to the notes, notes cut short. */
  readonly warnings: readonly string[];
}

/** A row of the export that is not a login the vault can hold, and why. */
export interface PasswordSkip {
  readonly row: number;
  readonly label: string;
  readonly reason: string;
}

export interface PasswordFile {
  readonly entries: readonly PasswordEntry[];
  readonly skipped: readonly PasswordSkip[];
}

/** Each source: what the picker says, the kinds of file it takes, and one line of help. */
export interface PasswordSourceInfo {
  readonly id: PasswordSource;
  readonly label: string;
  readonly accept: string;
  readonly hint: string;
}

const CSV_ACCEPT = '.csv,text/csv';
const JSON_ACCEPT = '.json,application/json';

export const PASSWORD_SOURCE_LIST: readonly PasswordSourceInfo[] = [
  {
    id: '1password-1pux',
    label: '1Password (1PUX)',
    accept: '.1pux,.zip',
    hint: '1Password 8: File › Export, 1PUX format. Logins, passwords, servers, routers, and secure notes.',
  },
  {
    id: '1password-csv',
    label: '1Password (CSV)',
    accept: CSV_ACCEPT,
    hint: '1Password 8: File › Export, CSV format. Logins and passwords only.',
  },
  {
    id: 'bitwarden-json',
    label: 'Bitwarden (JSON)',
    accept: JSON_ACCEPT,
    hint: 'Tools › Export vault, .json (not the encrypted kind). Folders and collections are kept.',
  },
  {
    id: 'bitwarden-csv',
    label: 'Bitwarden (CSV)',
    accept: CSV_ACCEPT,
    hint: 'Tools › Export vault, .csv, from a personal vault or an organization.',
  },
  {
    id: 'keeper-json',
    label: 'Keeper (JSON)',
    accept: JSON_ACCEPT,
    hint: 'Settings › Export › JSON. Folders and shared folders are kept.',
  },
  {
    id: 'keeper-csv',
    label: 'Keeper (CSV)',
    accept: CSV_ACCEPT,
    hint: 'Settings › Export › CSV: no header row; folder, title, login, password, website, notes.',
  },
  {
    id: 'lastpass-csv',
    label: 'LastPass (CSV)',
    accept: CSV_ACCEPT,
    hint: 'Advanced options › Export. Secure notes come in as notes without a password.',
  },
  {
    id: 'passportal-csv',
    label: 'Passportal (CSV)',
    accept: CSV_ACCEPT,
    hint: 'Settings › Import / Export › Export › Passwords, with or without the header row.',
  },
  {
    id: 'itglue-passwords',
    label: 'IT Glue passwords (CSV)',
    accept: CSV_ACCEPT,
    hint: 'passwords.csv from an IT Glue account export, exported with passwords included.',
  },
  {
    id: 'hudu-passwords',
    label: 'Hudu passwords (CSV or JSON)',
    accept: `${CSV_ACCEPT},${JSON_ACCEPT}`,
    hint: 'The passwords CSV of a Hudu export, or the API’s asset_passwords JSON.',
  },
  {
    id: 'generic-passwords',
    label: 'Another spreadsheet (CSV)',
    accept: CSV_ACCEPT,
    hint: 'Any CSV with a header row; choose which column is the name, username, password, and so on.',
  },
];

export function passwordSourceInfo(id: PasswordSource): PasswordSourceInfo {
  const info = PASSWORD_SOURCE_LIST.find((entry) => entry.id === id);
  if (info === undefined) {
    throw new Error(`Unknown password source ${id}`);
  }
  return info;
}

// --- One-time codes ------------------------------------------------------------

/** What the vault's own generator computes: RFC 6238 defaults. */
const DEFAULT_DIGITS = '6';
const DEFAULT_PERIOD = '30';
const DEFAULT_ALGORITHM = 'SHA1';
const BASE32 = /^[A-Z2-7]+=*$/u;

/** A one-time code as the vault keeps it: a seed it can use, or the address kept in the notes. */
interface OneTimeCode {
  readonly seed: string;
  /** Text for the notes when the code cannot be a seed; '' when it is one. */
  readonly note: string;
  readonly warning: string;
}

/** Read a one-time code as an export writes it: an otpauth address, a bare secret, or something else. */
export function readOneTimeCode(raw: string): OneTimeCode {
  const text = raw.trim();
  if (text === '') {
    return { seed: '', note: '', warning: '' };
  }
  if (text.toLowerCase().startsWith('otpauth://')) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return {
        seed: '',
        note: `One-time code: ${text}`,
        warning: 'Its one-time code is not a readable address; kept in the notes',
      };
    }
    const secret = (url.searchParams.get('secret') ?? '').replaceAll(/\s/gu, '').toUpperCase();
    const digits = url.searchParams.get('digits') ?? DEFAULT_DIGITS;
    const period = url.searchParams.get('period') ?? DEFAULT_PERIOD;
    const algorithm = (url.searchParams.get('algorithm') ?? DEFAULT_ALGORITHM).toUpperCase();
    if (!BASE32.test(secret)) {
      return {
        seed: '',
        note: `One-time code: ${text}`,
        warning: 'Its one-time code is not a readable address; kept in the notes',
      };
    }
    const standard =
      digits === DEFAULT_DIGITS && period === DEFAULT_PERIOD && algorithm === DEFAULT_ALGORITHM;
    if (standard) {
      return { seed: secret, note: '', warning: '' };
    }
    return {
      seed: '',
      note: `One-time code: ${text}`,
      warning: `Its one-time code is ${digits} digits every ${period} s by ${algorithm}, which the vault does not generate; the address is kept in the notes`,
    };
  }
  const bare = text.replaceAll(/[\s-]/gu, '').toUpperCase();
  if (BASE32.test(bare)) {
    return { seed: bare, note: '', warning: '' };
  }
  return {
    seed: '',
    note: `One-time code: ${text}`,
    warning: 'Its one-time code is not a base32 secret; kept in the notes',
  };
}

// --- Categories ------------------------------------------------------------------

/** Words in a folder, a type, a label, or an address that settle a vault category. */
const CATEGORY_WORDS: readonly (readonly [VaultCategory, readonly string[]])[] = [
  [
    'm365',
    [
      'microsoft 365',
      'office 365',
      'o365',
      'm365',
      'azure ad',
      'entra',
      'office com',
      'microsoftonline',
    ],
  ],
  ['dns', ['dns', 'cloudflare', 'route 53', 'route53']],
  ['registrar', ['registrar', 'domain registrar', 'godaddy', 'namecheap', 'network solutions']],
  ['isp', ['isp', 'internet service', 'broadband', 'comcast', 'spectrum', 'att', 'verizon']],
  ['camera_cloud', ['camera', 'cctv', 'nvr', 'verkada', 'eagle eye', 'hik connect', 'avigilon']],
];

/** The vault category the words suggest, or `other`. */
export function categoryOf(...texts: readonly string[]): VaultCategory {
  for (const text of texts) {
    const phrase = ` ${foldHeader(text)} `;
    for (const [category, words] of CATEGORY_WORDS) {
      if (words.some((word) => phrase.includes(` ${word} `))) {
        return category;
      }
    }
  }
  return 'other';
}

// --- Building an entry -----------------------------------------------------------

/** What a format reads from one login before it is tidied. */
interface RawLogin {
  readonly label: string;
  readonly username?: string;
  readonly password?: string;
  readonly totp?: string;
  readonly url?: string;
  readonly notes?: string;
  /** More facts for the notes, as "Label: value" lines. */
  readonly extras?: readonly (readonly [string, string])[];
  readonly folder?: string;
  readonly client?: string;
  readonly link?: string;
  /** A type word from the export, read for the category. */
  readonly kind?: string;
}

/** Text cut to `max` characters, with a warning when it was. */
function fit(text: string, max: number, what: string, warnings: string[]): string {
  if (text.length <= max) {
    return text;
  }
  warnings.push(`Its ${what} was longer than ${String(max)} characters and was cut`);
  return text.slice(0, max);
}

/** The entry a login becomes, or the reason it cannot be one. */
function entryOf(raw: RawLogin): PasswordEntry | { reason: string } {
  const warnings: string[] = [];
  const label = raw.label.trim() || (raw.url ?? '').trim() || (raw.username ?? '').trim();
  if (label === '') {
    return { reason: 'It has no name, address, or username to call it by' };
  }
  const password = raw.password ?? '';
  if (password.length > SECRET_MAX_LENGTH) {
    return { reason: `Its password is longer than ${String(SECRET_MAX_LENGTH)} characters` };
  }
  const code = readOneTimeCode(raw.totp ?? '');
  if (code.warning !== '') {
    warnings.push(code.warning);
  }
  const url = (raw.url ?? '').trim();
  const lines = [
    url === '' ? '' : `URL: ${url}`,
    (raw.notes ?? '').trim(),
    ...(raw.extras ?? [])
      .filter(([, value]) => value.trim() !== '')
      .map(([name, value]) => `${name}: ${value.trim()}`),
    code.note,
  ].filter((line) => line !== '');
  return {
    label: fit(label, VAULT_LABEL_MAX_LENGTH, 'name', warnings),
    username: fit((raw.username ?? '').trim(), SHORT_TEXT_MAX_LENGTH, 'username', warnings),
    password,
    totpSeed: code.seed,
    url,
    notes: fit(lines.join('\n'), CREDENTIAL_NOTES_MAX_LENGTH, 'notes', warnings),
    folder: (raw.folder ?? '').trim(),
    client: (raw.client ?? '').trim(),
    link: (raw.link ?? '').trim(),
    category: categoryOf(raw.kind ?? '', raw.folder ?? '', label, url),
    warnings,
  };
}

/** Collects entries and skips as a format reads its rows. */
class Collector {
  readonly entries: PasswordEntry[] = [];
  readonly skipped: PasswordSkip[] = [];

  add(row: number, raw: RawLogin): void {
    const entry = entryOf(raw);
    if ('reason' in entry) {
      this.skip(row, raw.label, entry.reason);
    } else {
      this.entries.push(entry);
    }
  }

  skip(row: number, label: string, reason: string): void {
    this.skipped.push({ row, label: label.trim() === '' ? `Row ${String(row)}` : label, reason });
  }

  done(): PasswordFile {
    return { entries: this.entries, skipped: this.skipped };
  }
}

// --- CSV formats -------------------------------------------------------------------

/** The row number a person sees in a spreadsheet: the header is row 1. */
const FIRST_DATA_ROW = 2;

function readOnePasswordCsv(text: string): PasswordFile {
  const out = new Collector();
  for (const [index, record] of keyedRows(csvTable(text)).entries()) {
    out.add(index + FIRST_DATA_ROW, {
      label: cellOf(record, 'title', 'name'),
      url: cellOf(record, 'url', 'website', 'urls'),
      username: cellOf(record, 'username', 'user name'),
      password: cellOf(record, 'password'),
      totp: cellOf(record, 'otpauth', 'one time password', 'totp'),
      notes: cellOf(record, 'notes', 'notesplain'),
      folder: cellOf(record, 'tags'),
    });
  }
  return out.done();
}

/** Bitwarden's `fields` cell: one "name: value" per line, split at the last ": ". */
function bitwardenFields(text: string): [string, string][] {
  return text
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const at = line.lastIndexOf(': ');
      return at === -1 ? ['Field', line] : [line.slice(0, at), line.slice(at + ': '.length)];
    });
}

function readBitwardenCsv(text: string): PasswordFile {
  const out = new Collector();
  for (const [index, record] of keyedRows(csvTable(text)).entries()) {
    const row = index + FIRST_DATA_ROW;
    const type = cellOf(record, 'type').toLowerCase();
    if (type !== '' && type !== 'login' && type !== 'note') {
      out.skip(row, cellOf(record, 'name'), `A Bitwarden ${type} is not a login`);
      continue;
    }
    out.add(row, {
      label: cellOf(record, 'name'),
      url: cellOf(record, 'login uri').split(',', 1)[0] ?? '',
      username: cellOf(record, 'login username'),
      password: cellOf(record, 'login password'),
      totp: cellOf(record, 'login totp'),
      notes: cellOf(record, 'notes'),
      extras: bitwardenFields(cellOf(record, 'fields')),
      folder: cellOf(record, 'folder', 'collections'),
    });
  }
  return out.done();
}

/** LastPass marks a secure note with this address. */
const LASTPASS_NOTE_URL = 'http://sn';

function readLastPassCsv(text: string): PasswordFile {
  const out = new Collector();
  for (const [index, record] of keyedRows(csvTable(text)).entries()) {
    const url = cellOf(record, 'url');
    const note = url.trim().toLowerCase() === LASTPASS_NOTE_URL;
    const grouping = cellOf(record, 'grouping');
    out.add(index + FIRST_DATA_ROW, {
      label: cellOf(record, 'name'),
      url: note ? '' : url,
      username: cellOf(record, 'username'),
      password: cellOf(record, 'password'),
      totp: cellOf(record, 'totp'),
      notes: cellOf(record, 'extra'),
      folder: grouping === '(none)' ? '' : grouping.replaceAll('\\', '/'),
    });
  }
  return out.done();
}

/**
 * Passportal's column order when the header row was left off (its export
 * makes the header optional), with the client's column and without: the
 * client password export and the My Vault export.
 */
const PASSPORTAL_WITH_CLIENT = [
  'passportal id',
  'client name',
  'credential',
  'username',
  'password',
  'description',
  'expires',
  'notes',
  'url',
  'folder',
  'totp secret',
];
const PASSPORTAL_WITHOUT_CLIENT = PASSPORTAL_WITH_CLIENT.filter((name) => name !== 'client name');

function readPassportalCsv(text: string): PasswordFile {
  const rows = parseCsv(text);
  const first = (rows[0] ?? []).map((value) => foldHeader(value.replaceAll(/\([^)]*\)/gu, '')));
  const hasHeader =
    first.includes('password') && (first.includes('username') || first.includes('credential'));
  const headers = hasHeader
    ? first
    : (rows[0]?.length ?? 0) >= PASSPORTAL_WITH_CLIENT.length
      ? PASSPORTAL_WITH_CLIENT
      : PASSPORTAL_WITHOUT_CLIENT;
  const body = hasHeader ? rows.slice(1) : rows;
  const out = new Collector();
  for (const [index, cells] of body.entries()) {
    const record = new Map(headers.map((header, at) => [header, cells[at] ?? '']));
    const credential = cellOf(record, 'credential', 'credential type');
    out.add(index + (hasHeader ? FIRST_DATA_ROW : 1), {
      label: cellOf(record, 'description', 'credential'),
      username: cellOf(record, 'username'),
      password: cellOf(record, 'password'),
      totp: cellOf(record, 'totp secret', 'totp'),
      url: cellOf(record, 'url'),
      notes: cellOf(record, 'notes'),
      extras: [
        ['Credential type', credential],
        ['Expires', cellOf(record, 'expires')],
      ],
      folder: cellOf(record, 'folder').replaceAll('//', '/'),
      client: cellOf(record, 'client name', 'client'),
      kind: credential,
    });
  }
  return out.done();
}

/**
 * IT Glue's passwords.csv, in the shape its account export and its import
 * template share: the organization by name, the password's category, and the
 * record it belongs to as a resource type and that record's export id.
 */
export function readItGluePasswords(text: string): PasswordFile {
  const out = new Collector();
  for (const [index, record] of keyedRows(csvTable(text)).entries()) {
    const row = index + FIRST_DATA_ROW;
    const archived = cellOf(record, 'archived').trim().toLowerCase();
    const resourceType = foldHeader(cellOf(record, 'resource type'));
    const resourceId = cellOf(record, 'resource id').trim();
    out.add(row, {
      label: cellOf(record, 'name'),
      username: cellOf(record, 'username'),
      password: cellOf(record, 'password'),
      totp: cellOf(record, 'otp secret'),
      url: cellOf(record, 'url'),
      notes: cellOf(record, 'notes'),
      extras: [['Archived in IT Glue', ['yes', 'true', '1'].includes(archived) ? 'Yes' : '']],
      folder: cellOf(record, 'password folder', 'folder'),
      client: cellOf(record, 'organization', 'organization name'),
      // A configuration's id, as the full export's configurations.csv names it.
      link:
        resourceType === 'configuration' && resourceId !== ''
          ? `itglue:configuration:${resourceId}`
          : '',
      kind: cellOf(record, 'password category', 'password category name'),
    });
  }
  return out.done();
}

/** Hudu's passwords as a CSV export lists them or as the API's asset_passwords hold them. */
function huduLogin(record: ReadonlyMap<string, string>): RawLogin {
  const passwordable = foldHeader(cellOf(record, 'passwordable type'));
  const passwordableId = cellOf(record, 'passwordable id').trim();
  return {
    label: cellOf(record, 'name'),
    username: cellOf(record, 'username'),
    password: cellOf(record, 'password'),
    totp: cellOf(record, 'otp secret'),
    url: cellOf(record, 'url', 'login url'),
    notes: cellOf(record, 'description', 'notes'),
    extras: [['Password type', cellOf(record, 'password type')]],
    folder: cellOf(record, 'password folder name', 'password folder', 'folder name', 'folder'),
    client: cellOf(record, 'company name', 'company'),
    link: passwordable === 'asset' && passwordableId !== '' ? `hudu:asset:${passwordableId}` : '',
    kind: cellOf(record, 'password type'),
  };
}

function readHuduCsv(text: string): PasswordFile {
  const out = new Collector();
  for (const [index, record] of keyedRows(csvTable(text)).entries()) {
    out.add(index + FIRST_DATA_ROW, huduLogin(record));
  }
  return out.done();
}

// --- JSON formats ------------------------------------------------------------------

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON');
  }
}

/** Bitwarden's item types (bitwarden/clients CipherType). */
const BITWARDEN_LOGIN = 1;
const BITWARDEN_NOTE = 2;
const BITWARDEN_TYPE_WORDS: Readonly<Record<number, string>> = {
  3: 'card',
  4: 'identity',
  5: 'SSH key',
};

function readBitwardenJson(text: string): PasswordFile {
  const json = parseJson(text);
  if (!isLoose(json)) {
    throw new Error('This is not a Bitwarden export');
  }
  if (json['encrypted'] === true) {
    throw new Error(
      json['passwordProtected'] === true
        ? 'This Bitwarden export is protected by a password; export it again as plain .json'
        : 'This Bitwarden export is encrypted to the account; export it again as plain .json',
    );
  }
  const folders = new Map(
    looseList(json['folders']).map((folder) => [str(folder, 'id'), str(folder, 'name')]),
  );
  const collections = new Map(
    looseList(json['collections']).map((collection) => [
      str(collection, 'id'),
      str(collection, 'name'),
    ]),
  );
  const items = json['items'];
  if (!Array.isArray(items)) {
    throw new TypeError('This Bitwarden export holds no items');
  }
  const out = new Collector();
  for (const [index, item] of looseList(items).entries()) {
    const row = index + 1;
    const type = Number(item['type']);
    const name = str(item, 'name');
    if (type !== BITWARDEN_LOGIN && type !== BITWARDEN_NOTE) {
      out.skip(
        row,
        name,
        `A Bitwarden ${BITWARDEN_TYPE_WORDS[type] ?? 'item of this type'} is not a login`,
      );
      continue;
    }
    const login = child(item, 'login');
    const uris = looseList(login?.['uris']);
    const collectionIds = Array.isArray(item['collectionIds']) ? item['collectionIds'] : [];
    const folder =
      folders.get(str(item, 'folderId')) ??
      collectionIds.map((id) => collections.get(String(id)) ?? '').find((value) => value !== '') ??
      '';
    out.add(row, {
      label: name,
      username: str(login, 'username'),
      password: str(login, 'password'),
      totp: str(login, 'totp'),
      url: str(uris[0], 'uri'),
      notes: str(item, 'notes'),
      extras: looseList(item['fields']).map((field) => [
        str(field, 'name') || 'Field',
        str(field, 'value'),
      ]),
      folder,
    });
  }
  return out.done();
}

/** Keeper's record types that are not logins. */
const KEEPER_NOT_LOGINS: ReadonlySet<string> = new Set([
  'bankcard',
  'bankaccount',
  'address',
  'contact',
  'birthcertificate',
  'driverlicense',
  'passport',
  'ssncard',
  'healthinsurance',
  'membership',
  'photo',
  'file',
]);

/** A Keeper custom field's label: `$type:label:1`, `$type::1`, or a plain label. */
function keeperFieldName(key: string): string {
  const parts = key.replace(/:\d+$/u, '').split(':');
  const label = parts[1] ?? '';
  const type = (parts[0] ?? '').replace(/^\$/u, '');
  return label === '' ? type : label;
}

function keeperValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => keeperValue(entry))
      .filter((entry) => entry !== '')
      .join(', ');
  }
  if (isLoose(value)) {
    return Object.values(value)
      .map((entry) => keeperValue(entry))
      .filter((entry) => entry !== '')
      .join(' ');
  }
  return typeof value === 'number' ? String(value) : '';
}

/** Keeper's folder: the shared folder, then the folder path inside it, backslashes as slashes. */
function keeperFolder(record: Loose): string {
  const first = looseList(record['folders'])[0];
  return [str(first, 'shared_folder'), str(first, 'folder')]
    .filter((part) => part !== '')
    .join('/')
    .replaceAll('\\', '/');
}

function readKeeperJson(text: string): PasswordFile {
  const json = parseJson(text);
  const records = Array.isArray(json)
    ? looseList(json)
    : isLoose(json)
      ? looseList(json['records'])
      : [];
  if (records.length === 0) {
    throw new Error('This Keeper export holds no records');
  }
  const out = new Collector();
  for (const [index, record] of records.entries()) {
    const row = index + 1;
    const type = str(record, '$type').toLowerCase();
    if (KEEPER_NOT_LOGINS.has(type)) {
      out.skip(row, str(record, 'title'), `A Keeper ${type} record is not a login`);
      continue;
    }
    const custom = child(record, 'custom_fields') ?? {};
    let totp = '';
    const extras: [string, string][] = [];
    for (const [key, value] of Object.entries(custom)) {
      const name = keeperFieldName(key);
      if (name === 'oneTimeCode' || key.startsWith('TFC:')) {
        totp = keeperValue(value);
      } else {
        extras.push([name, keeperValue(value)]);
      }
    }
    out.add(row, {
      label: str(record, 'title'),
      username: str(record, 'login'),
      password: str(record, 'password'),
      totp,
      url: str(record, 'login_url'),
      notes: str(record, 'notes'),
      extras,
      folder: keeperFolder(record),
      kind: type,
    });
  }
  return out.done();
}

/** Keeper's CSV: no header; folder, title, login, password, website, notes, shared folder, then name/value pairs. */
const KEEPER_FIXED_COLUMNS = 7;
const KEEPER_LEAST_COLUMNS = 6;

function readKeeperCsv(text: string): PasswordFile {
  const rows = parseCsv(text);
  const out = new Collector();
  for (const [index, cells] of rows.entries()) {
    const row = index + 1;
    const [
      folder = '',
      title = '',
      login = '',
      password = '',
      website = '',
      notes = '',
      shared = '',
    ] = cells;
    // Keeper's importer can be given a header row; a row that names its own columns is one.
    if (index === 0 && foldHeader(title) === 'title' && foldHeader(login) === 'login') {
      continue;
    }
    if (cells.length < KEEPER_LEAST_COLUMNS) {
      out.skip(row, title, 'The row has fewer columns than a Keeper export writes');
      continue;
    }
    let totp = '';
    let type = '';
    const extras: [string, string][] = [];
    for (let at = KEEPER_FIXED_COLUMNS; at + 1 < cells.length; at += 2) {
      const name = cells[at] ?? '';
      const value = cells[at + 1] ?? '';
      if (name === 'TFC:Keeper' || name.startsWith('$oneTimeCode')) {
        totp = value;
      } else if (name === '$type') {
        type = value.toLowerCase();
      } else if (name !== '$record_uid' && name !== '$empty_folder') {
        extras.push([keeperFieldName(name), value]);
      }
    }
    if (KEEPER_NOT_LOGINS.has(type)) {
      out.skip(row, title, `A Keeper ${type} record is not a login`);
      continue;
    }
    out.add(row, {
      label: title,
      username: login,
      password,
      totp,
      url: website,
      notes,
      extras,
      folder: [shared.replaceAll(/#(?:edit|reshare)/gu, ''), folder]
        .filter((part) => part.trim() !== '')
        .join('/')
        .replaceAll('\\', '/'),
      kind: type,
    });
  }
  return out.done();
}

function readHuduJson(text: string): PasswordFile {
  const json = parseJson(text);
  const list = Array.isArray(json)
    ? looseList(json)
    : isLoose(json)
      ? looseList(json['asset_passwords'] ?? json['passwords'] ?? json['data'])
      : [];
  if (list.length === 0) {
    throw new Error('No Hudu passwords found: the JSON holds no asset_passwords');
  }
  const out = new Collector();
  for (const [index, item] of list.entries()) {
    const record = new Map(
      Object.entries(item).map(([key, value]) => [
        foldHeader(key),
        str(item, key) || keeperValue(value),
      ]),
    );
    out.add(index + 1, huduLogin(record));
  }
  return out.done();
}

/** Hudu's passwords, as its export's CSV or its API's JSON, by the text's first character. */
export function readHuduPasswords(text: string): PasswordFile {
  const start = text.trimStart();
  return start.startsWith('{') || start.startsWith('[') ? readHuduJson(text) : readHuduCsv(text);
}

// --- 1Password 1PUX ---------------------------------------------------------------

/** 1Password's item categories (categoryUuid) that are not logins of any kind. */
const ONE_PASSWORD_NOT_LOGINS: Readonly<Record<string, string>> = {
  '002': 'credit card',
  '004': 'identity',
  '006': 'document',
  '101': 'bank account',
  '103': 'driver license',
  '104': 'outdoor license',
  '105': 'membership',
  '106': 'passport',
  '107': 'rewards program',
  '108': 'social security number',
  '113': 'medical record',
  '114': 'SSH key',
};
const ONE_PASSWORD_KINDS: Readonly<Record<string, string>> = {
  '109': 'wireless router',
  '110': 'server',
  '102': 'database',
  '111': 'email account',
  '112': 'API credential',
};

/** A 1PUX field value: one key naming its kind (`string`, `concealed`, `totp`, `url`, `email` …). */
function onePasswordValue(value: unknown): { kind: string; text: string } {
  if (!isLoose(value)) {
    return { kind: '', text: '' };
  }
  const [kind = '', inner] = Object.entries(value)[0] ?? [];
  if (kind === 'email' && isLoose(inner)) {
    return { kind, text: str(inner, 'email_address') };
  }
  return { kind, text: keeperValue(inner) };
}

/** One 1PUX item, unwrapped from the `{ item }` an older export put around it. */
function onePasswordItems(vault: Loose): Loose[] {
  return looseList(vault['items']).map((entry) => child(entry, 'item') ?? entry);
}

function readOnePasswordItem(out: Collector, row: number, item: Loose, vaultName: string): void {
  const overview = child(item, 'overview');
  const details = child(item, 'details');
  const title = str(overview, 'title');
  const category = str(item, 'categoryUuid');
  if (item['trashed'] === true || str(item, 'state') === 'trashed') {
    out.skip(row, title, 'It is in the 1Password trash');
    return;
  }
  const notLogin = ONE_PASSWORD_NOT_LOGINS[category];
  if (notLogin !== undefined) {
    out.skip(row, title, `A 1Password ${notLogin} is not a login`);
    return;
  }
  const loginFields = looseList(details?.['loginFields']);
  const designated = (designation: string) =>
    str(
      loginFields.find((field) => str(field, 'designation') === designation),
      'value',
    );
  let username = designated('username');
  let password = designated('password') || str(details, 'password');
  let totp = '';
  const extras: [string, string][] = [];
  for (const section of looseList(details?.['sections'])) {
    for (const field of looseList(section['fields'])) {
      const title = str(field, 'title');
      const value = onePasswordValue(field['value']);
      const named = foldHeader(title);
      if (value.kind === 'totp' && totp === '') {
        totp = value.text;
      } else if (named === 'username' && username === '') {
        username = value.text;
      } else if (named === 'password' && password === '') {
        password = value.text;
      } else if (value.text !== '') {
        extras.push([title === '' ? 'Field' : title, value.text]);
      }
    }
  }
  const urls = looseList(overview?.['urls']);
  const tags = Array.isArray(overview?.['tags']) ? overview['tags'] : [];
  out.add(row, {
    label: title,
    username,
    password,
    totp,
    url: str(overview, 'url') || str(urls[0], 'url'),
    notes: str(details, 'notesPlain'),
    extras: [
      ...(str(item, 'state') === 'archived'
        ? [['Archived in 1Password', 'Yes'] as [string, string]]
        : []),
      ...extras,
    ],
    folder: [vaultName, typeof tags[0] === 'string' ? tags[0] : '']
      .filter((part) => part !== '')
      .join('/'),
    kind: ONE_PASSWORD_KINDS[category] ?? '',
  });
}

/** A 1PUX archive: `export.data`, the accounts, their vaults, and each vault's items. */
async function readOnePassword1pux(source: ByteSource): Promise<PasswordFile> {
  let archive;
  try {
    archive = await openZip(source);
  } catch (error) {
    throw new Error(
      error instanceof ZipError
        ? `This is not a 1PUX export: ${error.message}`
        : 'This is not a 1PUX export',
    );
  }
  const data = archive.named('export.data');
  if (data === null) {
    throw new Error('This archive has no export.data, so it is not a 1PUX export');
  }
  const json = parseJson(decodeText(await archive.read(data)).text);
  const out = new Collector();
  let row = 0;
  for (const account of isLoose(json) ? looseList(json['accounts']) : []) {
    for (const vault of looseList(account['vaults'])) {
      const vaultName = str(child(vault, 'attrs'), 'name');
      for (const item of onePasswordItems(vault)) {
        row += 1;
        readOnePasswordItem(out, row, item, vaultName);
      }
    }
  }
  if (row === 0) {
    throw new Error('This 1PUX export holds no items');
  }
  return out.done();
}

/** Read a password export of a known source. The 1PUX archive is read from its bytes; the rest from their text. */
export async function readPasswordFile(
  sourceId: Exclude<PasswordSource, 'generic-passwords'>,
  file: ByteSource,
): Promise<PasswordFile> {
  if (sourceId === '1password-1pux') {
    return await readOnePassword1pux(file);
  }
  const { text } = decodeText(await file.read(0, file.size));
  switch (sourceId) {
    case '1password-csv': {
      return readOnePasswordCsv(text);
    }
    case 'bitwarden-json': {
      return readBitwardenJson(text);
    }
    case 'bitwarden-csv': {
      return readBitwardenCsv(text);
    }
    case 'keeper-json': {
      return readKeeperJson(text);
    }
    case 'keeper-csv': {
      return readKeeperCsv(text);
    }
    case 'lastpass-csv': {
      return readLastPassCsv(text);
    }
    case 'passportal-csv': {
      return readPassportalCsv(text);
    }
    case 'itglue-passwords': {
      return readItGluePasswords(text);
    }
    case 'hudu-passwords': {
      return readHuduPasswords(text);
    }
  }
}

// --- A spreadsheet of any shape ------------------------------------------------------

/** What a column of a password spreadsheet can fill. */
export const PASSWORD_FIELDS = [
  'ignore',
  'label',
  'username',
  'password',
  'totp',
  'url',
  'notes',
  'folder',
  'client',
] as const;
export type PasswordField = (typeof PASSWORD_FIELDS)[number];

export const PASSWORD_FIELD_LABELS: Readonly<Record<PasswordField, string>> = {
  ignore: 'Ignore',
  label: 'Name',
  username: 'Username',
  password: 'Password',
  totp: 'One-time code',
  url: 'Address (URL)',
  notes: 'Notes',
  folder: 'Folder',
  client: 'Client',
};

/** Header names (folded) that preset each field. */
const PASSWORD_PRESET: Readonly<Record<Exclude<PasswordField, 'ignore'>, readonly string[]>> = {
  label: ['name', 'title', 'label', 'description', 'account', 'entry'],
  username: ['username', 'user name', 'login', 'user', 'email', 'login name'],
  password: ['password', 'pass', 'secret', 'login password'],
  totp: [
    'totp',
    'otp',
    'otp secret',
    'one time code',
    'one time password',
    'otpauth',
    'mfa',
    '2fa',
  ],
  url: ['url', 'website', 'web site', 'site', 'address', 'login url', 'uri'],
  notes: ['notes', 'note', 'comments', 'extra'],
  folder: ['folder', 'group', 'grouping', 'category', 'collection'],
  client: ['client', 'client name', 'company', 'organization', 'customer'],
};

/** The preset's field for each header; each field is taken by the first column that names it. */
export function passwordMapping(headers: readonly string[]): PasswordField[] {
  const taken = new Set<PasswordField>();
  return headers.map((header) => {
    const folded = foldHeader(header);
    for (const [field, names] of Object.entries(PASSWORD_PRESET) as [
      Exclude<PasswordField, 'ignore'>,
      readonly string[],
    ][]) {
      if (!taken.has(field) && names.includes(folded)) {
        taken.add(field);
        return field;
      }
    }
    return 'ignore';
  });
}

/** A spreadsheet's rows read through a mapping of its columns. */
export function readMappedPasswords(
  table: RawTable,
  mapping: readonly PasswordField[],
): PasswordFile {
  const out = new Collector();
  for (const [index, cells] of table.rows.entries()) {
    const values = new Map<PasswordField, string>();
    for (const [column, field] of mapping.entries()) {
      if (field !== 'ignore' && (values.get(field) ?? '') === '') {
        values.set(field, cells[column] ?? '');
      }
    }
    out.add(index + FIRST_DATA_ROW, {
      label: values.get('label') ?? '',
      username: values.get('username') ?? '',
      password: values.get('password') ?? '',
      totp: values.get('totp') ?? '',
      url: values.get('url') ?? '',
      notes: values.get('notes') ?? '',
      folder: values.get('folder') ?? '',
      client: values.get('client') ?? '',
    });
  }
  return out.done();
}
