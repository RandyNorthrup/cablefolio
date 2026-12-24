// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { foldHeader } from '../../shared/import-origin.ts';
import {
  type Extra,
  ITEM_TYPE_DEFINITIONS,
  type ItemType,
  WLAN_BROADCAST_FIELD,
} from '../../shared/item-types.ts';
import { formatMac, isIpAddress } from '../../shared/network.ts';
import { makeFromMac } from '../../shared/oui.ts';
import { type ImportRow, importRowSchema } from '../../shared/schemas/import.ts';

// From a parsed table to device rows. A mapping names the field each
// column feeds; `mapRows` reads the cells through it, tidies the addresses
// (a MAC to lower-case colon form, an IP checked as one), guesses a type
// from the words the row carries, and says what it could not use. The
// person then adjusts the mapping and the types before `toImportRow`
// builds what the Worker receives. Everything here is pure.

/** What a column can feed. `type` is words a type is guessed from; `extra` keeps the column as a key/value. */
export const IMPORT_FIELDS = [
  'ignore',
  'name',
  'make',
  'model',
  'serial',
  'ipAddress',
  'macAddress',
  'firmware',
  'type',
  'ssid',
  'channel',
  'extra',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Readonly<Record<ImportField, string>> = {
  ignore: 'Ignore',
  name: 'Name',
  make: 'Make',
  model: 'Model',
  serial: 'Serial',
  ipAddress: 'IP address',
  macAddress: 'MAC address',
  firmware: 'Firmware',
  type: 'Type words',
  ssid: 'SSID (Wi-Fi details)',
  channel: 'Channel (Wi-Fi details)',
  extra: 'Extra (key and value)',
};

/** The fields that hold one value each; `extra` columns are kept one by one. */
export type ValueField = Exclude<ImportField, 'ignore' | 'extra'>;
export type FieldValues = Readonly<Record<ValueField, string>>;

/** What a source knows about its files: the preset and its own vocabulary (sources.ts). */
export interface SourceRules {
  /** Folded header names (`foldHeader`) that feed each field. */
  readonly columns: Readonly<Partial<Record<ImportField, readonly string[]>>>;
  /** A make every row shares when the file does not say (a Meraki inventory is all Meraki). */
  readonly make?: string;
  /** Every row is this type, whatever the words say. */
  readonly fixedType?: ItemType;
  /** A type the source's own vocabulary settles; null defers to the word table. */
  readonly typeOf?: (values: FieldValues) => ItemType | null;
}

const NO_VALUES: FieldValues = {
  name: '',
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  type: '',
  ssid: '',
  channel: '',
};

/**
 * Words that settle a type, in the order they are tried: a more specific
 * kind before the ones its names could also carry ("UniFi Switch" is a
 * switch, not an access point). Matching is by whole word, so "ups" does
 * not hide in "groups".
 */
const TYPE_WORDS: readonly (readonly [ItemType, readonly string[]])[] = [
  ['switch', ['switch', 'usw', 'usl']],
  ['camera', ['camera', 'ip camera', 'axis', 'hikvision', 'dahua', 'reolink', 'doorbell']],
  ['nvr', ['nvr', 'recorder', 'unvr']],
  // A 3D printer is read before the plain printer, since "3d printer" carries
  // the word "printer" too. `foldHeader` splits a digit from the capital after
  // it ("3D Printer" → "3 d printer"), so both spellings are listed.
  [
    'printer_3d',
    ['3d printer', '3 d printer', 'prusa', 'bambu', 'ultimaker', 'formlabs', 'makerbot'],
  ],
  ['printer', ['printer', 'mfp']],
  ['phone', ['phone', 'voip', 'yealink', 'polycom']],
  ['server_nas', ['nas', 'synology', 'qnap', 'server']],
  ['firewall', ['firewall', 'security appliance']],
  ['router', ['router', 'gateway', 'udm', 'usg', 'ugw', 'uxg', 'ucg', 'dream machine']],
  ['ups', ['ups', 'apc', 'eaton', 'cyberpower']],
  ['modem_ont', ['modem', 'ont']],
  // A laptop is its own type since J8; the desktop shapes stay `computer`.
  // `foldHeader` splits a camel-cased model ("MacBook" → "mac book"), so the
  // run-together spelling and the split one are both listed.
  ['laptop', ['laptop', 'notebook', 'macbook', 'mac book', 'thinkpad', 'think pad', 'latitude']],
  ['screen', ['screen', 'display', 'monitor', 'tv', 'television', 'signage', 'video wall']],
  ['computer', ['computer', 'desktop', 'workstation', 'imac', 'mini pc', 'thin client']],
  ['controller', ['controller', 'cloud key', 'cloudkey']],
  ['access_point', ['access point', 'ap', 'wifi', 'wi fi', 'wireless', 'unifi', 'uap', 'u6', 'u7']],
];

function typeFromWords(text: string): ItemType | null {
  const phrase = ` ${foldHeader(text)} `;
  if (phrase.trim() === '') {
    return null;
  }
  for (const [type, words] of TYPE_WORDS) {
    if (words.some((word) => phrase.includes(` ${word} `))) {
      return type;
    }
  }
  return null;
}

/**
 * The type the words suggest, reading each text in turn (the type column
 * first, then the model, make, and name) and stopping at the first that
 * names one; `other` when none does.
 */
export function guessType(texts: readonly string[]): ItemType {
  for (const text of texts) {
    const type = typeFromWords(text);
    if (type !== null) {
      return type;
    }
  }
  return 'other';
}

/** The preset's field for each header, `ignore` for a column no preset name matches. */
export function presetMapping(source: SourceRules, headers: readonly string[]): ImportField[] {
  return headers.map((header) => {
    const folded = foldHeader(header);
    for (const field of IMPORT_FIELDS) {
      if (field !== 'ignore' && source.columns[field]?.includes(folded) === true) {
        return field;
      }
    }
    return 'ignore';
  });
}

export interface MappedRow {
  /** The row's place among the file's data rows, from 0. */
  readonly index: number;
  /** The cells as read, for the table. */
  readonly cells: readonly string[];
  /** One value per field: the first non-empty cell among the columns mapped to it. */
  readonly values: FieldValues;
  readonly extras: readonly Extra[];
  readonly guessedType: ItemType;
  /** What the row could not carry as it was, in words for the table. */
  readonly warnings: readonly string[];
}

/** The MAC as stored, or blank with a word when the text is not one. */
function tidyMac(raw: string, warnings: string[]): string {
  const text = raw.trim();
  if (text === '') {
    return '';
  }
  const mac = formatMac(text);
  if (mac === null) {
    warnings.push(`MAC address "${text}" is not one; left blank`);
    return '';
  }
  return mac;
}

/** The IP as typed, or blank with a word when it is not an address. */
function tidyIp(raw: string, warnings: string[]): string {
  const text = raw.trim();
  if (text === '' || isIpAddress(text)) {
    return text;
  }
  warnings.push(`IP address "${text}" is not one; left blank`);
  return '';
}

function readValues(
  headers: readonly string[],
  mapping: readonly ImportField[],
  cells: readonly string[],
): { values: Record<ValueField, string>; extras: Extra[] } {
  const values: Record<ValueField, string> = { ...NO_VALUES };
  const extras: Extra[] = [];
  for (const [column, field] of mapping.entries()) {
    const cell = (cells[column] ?? '').trim();
    if (field === 'ignore' || cell === '') {
      continue;
    }
    if (field === 'extra') {
      const header = headers[column]?.trim() ?? '';
      extras.push({ key: header === '' ? `Column ${String(column + 1)}` : header, value: cell });
    } else if (values[field] === '') {
      values[field] = cell;
    }
  }
  return { values, extras };
}

/** The type for a row: the source's fixed type, its own vocabulary, or the words. */
function typeFor(source: SourceRules, values: FieldValues): ItemType {
  if (source.fixedType !== undefined) {
    return source.fixedType;
  }
  return (
    source.typeOf?.(values) ?? guessType([values.type, values.model, values.make, values.name])
  );
}

/** Every data row read through the mapping. */
export function mapRows(
  source: SourceRules,
  headers: readonly string[],
  mapping: readonly ImportField[],
  rows: readonly (readonly string[])[],
): MappedRow[] {
  return rows.map((cells, index) => {
    const warnings: string[] = [];
    const { values, extras } = readValues(headers, mapping, cells);
    values.macAddress = tidyMac(values.macAddress, warnings);
    values.ipAddress = tidyIp(values.ipAddress, warnings);
    if (values.make === '' && source.make !== undefined) {
      values.make = source.make;
    }
    // A file with no make column still names the maker in the MAC's own prefix.
    // The source's own make wins, since it knows the file; an address the table
    // does not carry leaves the field blank.
    if (values.make === '') {
      const fromMac = makeFromMac(values.macAddress);
      if (fromMac !== '') {
        values.make = fromMac;
        warnings.push(`Make read from the MAC address: ${fromMac}`);
      }
    }
    const guessedType = typeFor(source, values);
    const mapped = { index, cells, values, extras, guessedType, warnings };
    const checked = z.safeParse(importRowSchema, toImportRow(mapped, guessedType));
    if (!checked.success) {
      const issue = checked.error.issues[0];
      warnings.push(
        issue === undefined
          ? 'Will be skipped'
          : `Will be skipped: ${issue.path.map(String).join('.')} ${issue.message}`,
      );
    }
    return mapped;
  });
}

/** The row as the Worker receives it, with the Wi-Fi details only where the type has them. */
export function toImportRow(mapped: MappedRow, type: ItemType): ImportRow {
  const { values, extras } = mapped;
  const keys = new Set(ITEM_TYPE_DEFINITIONS[type].fields.map((field) => field.key));
  const details: Record<string, unknown> = {};
  // The SSID travels beside the details: the Worker turns it into a WLAN of the
  // client and puts that row's id on the device.
  const ssid = values.ssid !== '' && keys.has(WLAN_BROADCAST_FIELD) ? values.ssid : '';
  if (values.channel !== '' && keys.has('radios')) {
    // A scan names one channel per BSSID; it becomes the first radio's channel.
    details['radios'] = [{ band: '', channel: values.channel, width: '', txPower: '' }];
  }
  return {
    ssid,
    type,
    name: values.name,
    make: values.make,
    model: values.model,
    serial: values.serial,
    ipAddress: values.ipAddress,
    macAddress: values.macAddress,
    firmware: values.firmware,
    details,
    extras: [...extras],
  };
}
