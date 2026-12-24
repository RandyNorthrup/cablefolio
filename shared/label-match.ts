// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_ID_PAD,
  CABLE_ID_PREFIX,
  LABEL_MATCH_NEAR_MIN_CONFIDENCE,
  LABEL_MATCH_NEAR_MIN_LENGTH,
  LABEL_TOKEN_MIN_LENGTH,
  MAC_HEX_DIGITS,
} from './constants.ts';
import { commonRecord } from './i18n/index.ts';
import { formatMac, macHexDigits } from './network.ts';
import type { NodeType } from './schemas/common.ts';

// What a label's text names. The camera reads a sticker with on-device OCR, and
// OCR confuses the characters people confuse — O and 0, I and 1, S and 5 — so a
// reading is matched to the estate by rules that tolerate exactly those
// mistakes and nothing looser:
//
//   - field keys first: the token after "S/N", "MAC", "P/N" … is that field;
//     a bare token is tried against every field;
//   - a MAC is twelve hex digits in any of the usual groupings, read after
//     mapping the letters OCR mistakes for digits that are not hex (O→0,
//     I/L/|→1, S→5, G→6, Z→2, T→7); B and D are hex, so they stay;
//   - a serial or a short ID is compared exactly, then by a "skeleton" in
//     which each confusable character becomes its class on both sides, then
//     — for long serials read with confidence — within one edit;
//   - a generated cable ID is its number, so "CBL 7", "CBL-0007" and
//     "C8L-0007" are one ID;
//   - the property the technician is standing in is asked first, then its
//     client, then the estate, and a match must be the only one in its tier:
//     two candidates are a pick list, never a guess.
//
// The same code runs in the Worker against the database (worker/db/search.ts)
// and in the browser against the kept offline copy (src/offline/kept-labels.ts).
// It never writes anything: the caller shows the match and waits for "Use".

/** The fields a label's text can name and a record can be found by. */
export const LABEL_MATCH_FIELDS = ['serial', 'mac', 'shortId', 'cableId'] as const;
export type LabelMatchField = (typeof LABEL_MATCH_FIELDS)[number];

export const LABEL_MATCH_FIELD_LABELS: Readonly<Record<LabelMatchField, string>> = commonRecord({
  serial: 'label.label_match_field.serial',
  mac: 'label.label_match_field.mac',
  shortId: 'label.label_match_field.shortid',
  cableId: 'label.label_match_field.cableid',
});

/** A key printed before a value, and the field it introduces; null for keys that identify nothing. */
const FIELD_KEYS: readonly { readonly pattern: string; readonly field: LabelMatchField | null }[] =
  [
    { pattern: String.raw`S\/N|SN|SER(?:IAL)?\.?\s*(?:NO|NUMBER|#)?\.?`, field: 'serial' },
    { pattern: String.raw`MAC(?:\s*(?:ID|ADDR(?:ESS)?))?|HW\s*ADDR(?:ESS)?`, field: 'mac' },
    { pattern: String.raw`CABLE(?:\s*ID)?`, field: 'cableId' },
    { pattern: String.raw`P\/N|PN|M\/N|MODEL|IP`, field: null },
  ];

/**
 * A key where it starts a word and is followed by a separator: "S/N:", "MAC ",
 * "Serial No." — never the start of a longer word ("SNMP", "MACHINE").
 */
const KEY_PATTERN = new RegExp(
  String.raw`(?:^|\s)(?<key>${FIELD_KEYS.map((key) => key.pattern).join('|')})(?:\s*[:#]\s*|\s+)`,
  'gu',
);

/** Characters that only separate parts of a value. */
const SEPARATORS = /[\s\-_.:/]/gu;

/**
 * The confusable classes a skeleton maps each character to. The Worker
 * builds its SQL from this same list, so the database and the browser agree.
 */
export const SKELETON_SUBSTITUTIONS: readonly (readonly [string, string])[] = [
  ['O', '0'],
  ['Q', '0'],
  ['D', '0'],
  ['I', '1'],
  ['L', '1'],
  ['S', '5'],
  ['B', '8'],
  ['Z', '2'],
  ['G', '6'],
];

/** The separators a skeleton drops, as the SQL `replace` chain needs them. */
export const SKELETON_SEPARATORS: readonly string[] = [' ', '-', '_', '.', ':', '/'];

/** Upper case, separators gone, each confusable character replaced by its class. */
export function skeleton(text: string): string {
  let result = text.toUpperCase().replaceAll(SEPARATORS, '');
  for (const [from, to] of SKELETON_SUBSTITUTIONS) {
    result = result.replaceAll(from, to);
  }
  return result;
}

/** Upper case with the separators gone: what an exact comparison sees. */
function plain(text: string): string {
  return text.toUpperCase().replaceAll(SEPARATORS, '');
}

/** The letters OCR reads for digits that are not hex; B and D are hex and stay. */
const MAC_CONFUSABLES: readonly (readonly [RegExp, string])[] = [
  [/O/gu, '0'],
  [/[IL|]/gu, '1'],
  [/S/gu, '5'],
  [/G/gu, '6'],
  [/Z/gu, '2'],
  [/T/gu, '7'],
];

/** Six groups of two, three groups of four, or twelve in a row, with OCR's confusable letters allowed. */
const MAC_SHAPES = [
  /\b(?:[0-9A-Z|]{2}[\s:-]){5}[0-9A-Z|]{2}\b/gu,
  /\b[0-9A-Z|]{4}\.[0-9A-Z|]{4}\.[0-9A-Z|]{4}\b/gu,
  /\b[0-9A-Z|]{12}\b/gu,
];

/** A run that looks like a MAC, as colon pairs once its confusables are mapped; null when it is not one. */
export function macFromReading(raw: string): string | null {
  let text = raw.toUpperCase();
  for (const [pattern, digit] of MAC_CONFUSABLES) {
    text = text.replace(pattern, digit);
  }
  const digits = macHexDigits(text);
  return digits.length === MAC_HEX_DIGITS && /^[\s0-9A-F:.-]+$/u.test(text)
    ? formatMac(digits)
    : null;
}

/** "CBL 7", "CBL-0007", "C8L-0007" → 7; null when the text names no generated cable ID. */
export function cableNumber(text: string): number | null {
  const match = new RegExp(String.raw`^${CABLE_ID_PREFIX}0*(?<number>\d+)$`, 'u').exec(
    skeletonOfCableId(text),
  );
  const number = match?.groups?.['number'];
  return number === undefined ? null : Number(number);
}

/**
 * A cable ID's skeleton with its prefix read back as letters: the skeleton
 * turns "CBL" into "C81", so the prefix is put back before the number is read.
 */
function skeletonOfCableId(text: string): string {
  const head = skeleton(CABLE_ID_PREFIX);
  const shape = skeleton(text);
  return shape.startsWith(head) ? `${CABLE_ID_PREFIX}${shape.slice(head.length)}` : shape;
}

/** The generated cable ID a number stands for: 7 → "CBL-0007". */
function cableIdOf(number: number): string {
  return `${CABLE_ID_PREFIX}-${String(number).padStart(CABLE_ID_PAD, '0')}`;
}

/** One value read off a label, with the field its key named, if any. */
export interface LabelToken {
  readonly field: LabelMatchField | null;
  readonly text: string;
  /** True when a key such as "MODEL" says this token identifies nothing. */
  readonly ignored: boolean;
}

/** What a label's text says, split for matching. */
export interface LabelReading {
  readonly tokens: readonly LabelToken[];
  /** Every MAC on the label, as colon pairs. */
  readonly macs: readonly string[];
  /** Every generated cable ID number on the label. */
  readonly cableNumbers: readonly number[];
}

interface KeyInfo {
  readonly field: LabelMatchField | null;
  readonly ignored: boolean;
}

function fieldOfKey(key: string): KeyInfo {
  for (const entry of FIELD_KEYS) {
    if (new RegExp(`^(?:${entry.pattern})$`, 'u').test(key.trim())) {
      return { field: entry.field, ignored: entry.field === null };
    }
  }
  return { field: null, ignored: false };
}

/** The words of one stretch of a line; the first is the keyed value when a key came before it. */
function wordsOf(segment: string, keyed: KeyInfo | null): LabelToken[] {
  const words = segment
    .split(/\s+/u)
    .map((word) => word.replaceAll(/^[^0-9A-Z]+|[^0-9A-Z]+$/gu, ''))
    .filter((word) => word.length >= LABEL_TOKEN_MIN_LENGTH);
  return words.map((text, index) =>
    index === 0 && keyed !== null
      ? { field: keyed.field, text, ignored: keyed.ignored }
      : { field: null, text, ignored: false },
  );
}

/** One line's tokens: each key claims the word after it, the rest are bare. */
function lineTokens(line: string): LabelToken[] {
  const tokens: LabelToken[] = [];
  let keyed: KeyInfo | null = null;
  let at = 0;
  for (const match of line.matchAll(KEY_PATTERN)) {
    tokens.push(...wordsOf(line.slice(at, match.index), keyed));
    keyed = fieldOfKey(match.groups?.['key'] ?? '');
    at = match.index + match[0].length;
  }
  tokens.push(...wordsOf(line.slice(at), keyed));
  return tokens;
}

/** Split a label's text into keyed and bare tokens, and pick out its MACs and cable IDs. */
export function readLabel(text: string): LabelReading {
  const upper = text.toUpperCase();
  const macs = new Set<string>();
  for (const shape of MAC_SHAPES) {
    for (const match of upper.matchAll(shape)) {
      const mac = macFromReading(match[0]);
      if (mac !== null) {
        macs.add(mac);
      }
    }
  }
  const cableNumbers = new Set<number>();
  for (const match of upper.matchAll(/C[B8]L[\s-]?[0-9OQD]{1,6}\b/gu)) {
    const number = cableNumber(match[0]);
    if (number !== null) {
      cableNumbers.add(number);
    }
  }
  return {
    tokens: upper.split(/\r?\n/u).flatMap((line) => lineTokens(line)),
    macs: [...macs],
    cableNumbers: [...cableNumbers],
  };
}

/** A record a label may name, with the values it can be found by. */
export interface LabelCandidate {
  readonly type: NodeType;
  readonly id: string;
  readonly name: string;
  /** Where it is, for the pick list: "Clinic › Closet › Rack A". */
  readonly path: string;
  readonly propertyId: string | null;
  readonly clientId: string;
  readonly identifier: string;
  readonly serial: string;
  /** Every MAC the device carries, the main one first. */
  readonly macs: readonly string[];
  readonly cableId: string;
  /** For a run, where it goes ("→ Core switch port 3"), shown beside it for confirmation. */
  readonly detail: string;
}

/** How closely a value matched: exactly, by skeleton, or within one edit. */
export const LABEL_MATCH_STRENGTHS = ['exact', 'skeleton', 'near'] as const;
export type LabelMatchStrength = (typeof LABEL_MATCH_STRENGTHS)[number];
const STRENGTH_RANK: Readonly<Record<LabelMatchStrength, number>> = {
  exact: 3,
  skeleton: 2,
  near: 1,
};

/** Where a candidate is, measured from where the technician stands, nearest first. */
export const LABEL_MATCH_TIERS = ['property', 'client', 'all'] as const;
export type LabelMatchTier = (typeof LABEL_MATCH_TIERS)[number];

export interface LabelMatch {
  readonly candidate: LabelCandidate;
  readonly field: LabelMatchField;
  /** The record's own value that matched, as stored. */
  readonly value: string;
  readonly strength: LabelMatchStrength;
  readonly tier: LabelMatchTier;
}

export type LabelVerdict =
  | { readonly kind: 'one'; readonly match: LabelMatch }
  | { readonly kind: 'several'; readonly matches: readonly LabelMatch[] }
  | { readonly kind: 'none' };

/** Where the technician is: the property and client of the page the reader was opened on. */
export interface LabelScope {
  readonly propertyId: string | null;
  readonly clientId: string | null;
}

/** Whether two strings are the same or one insertion, deletion, or substitution apart. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  if (Math.abs(a.length - b.length) > 1) {
    return false;
  }
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) {
    index += 1;
  }
  return shorter.length === longer.length
    ? shorter.slice(index + 1) === longer.slice(index + 1)
    : shorter.slice(index) === longer.slice(index + 1);
}

/** How a token compares to a stored value; null when it does not. */
function compare(token: string, stored: string, allowNear: boolean): LabelMatchStrength | null {
  if (stored.trim() === '') {
    return null;
  }
  if (plain(token) === plain(stored)) {
    return 'exact';
  }
  const tokenShape = skeleton(token);
  const storedShape = skeleton(stored);
  if (tokenShape === storedShape) {
    return 'skeleton';
  }
  return allowNear &&
    Math.min(tokenShape.length, storedShape.length) >= LABEL_MATCH_NEAR_MIN_LENGTH &&
    withinOneEdit(tokenShape, storedShape)
    ? 'near'
    : null;
}

function better(a: LabelMatch | null, b: LabelMatch | null): LabelMatch | null {
  if (a === null) {
    return b;
  }
  return b === null || STRENGTH_RANK[a.strength] >= STRENGTH_RANK[b.strength] ? a : b;
}

function tierOf(candidate: LabelCandidate, scope: LabelScope): LabelMatchTier {
  if (scope.propertyId !== null && candidate.propertyId === scope.propertyId) {
    return 'property';
  }
  return scope.clientId !== null && candidate.clientId === scope.clientId ? 'client' : 'all';
}

/** The best way a reading names one candidate, or null when it does not. */
function bestMatch(
  reading: LabelReading,
  candidate: LabelCandidate,
  tier: LabelMatchTier,
  confident: boolean,
): LabelMatch | null {
  let best: LabelMatch | null = null;
  const found = (field: LabelMatchField, value: string, strength: LabelMatchStrength) => {
    best = better(best, { candidate, field, value, strength, tier });
  };
  for (const mac of reading.macs) {
    const stored = candidate.macs.find((entry) => macHexDigits(entry) === macHexDigits(mac));
    if (stored !== undefined) {
      found('mac', stored, 'exact');
    }
  }
  const number = cableNumber(candidate.cableId);
  if (number !== null && reading.cableNumbers.includes(number)) {
    found('cableId', candidate.cableId, 'exact');
  }
  for (const token of reading.tokens) {
    if (token.ignored) {
      continue;
    }
    if (token.field === null || token.field === 'serial') {
      const strength = compare(token.text, candidate.serial, confident);
      if (strength !== null) {
        found('serial', candidate.serial, strength);
      }
    }
    if (token.field === null) {
      const strength = compare(token.text, candidate.identifier, false);
      if (strength !== null) {
        found('shortId', candidate.identifier, strength);
      }
    }
    if ((token.field === null || token.field === 'cableId') && number === null) {
      // A typed cable ID (a jack number, a drawing reference) by skeleton.
      const strength = compare(token.text, candidate.cableId, false);
      if (strength !== null) {
        found('cableId', candidate.cableId, strength);
      }
    }
  }
  return best;
}

/**
 * The record a label names: the nearest tier with any match decides, and
 * within it only the strongest matches count; one is the answer, more than
 * one is a pick list, none is none. `confidence` is the OCR's own (0–100);
 * a near match is only considered when it is high.
 */
export function matchLabel(
  reading: LabelReading,
  candidates: readonly LabelCandidate[],
  scope: LabelScope,
  confidence: number,
): LabelVerdict {
  const confident = confidence >= LABEL_MATCH_NEAR_MIN_CONFIDENCE;
  const matches = candidates.flatMap((candidate) => {
    const match = bestMatch(reading, candidate, tierOf(candidate, scope), confident);
    return match === null ? [] : [match];
  });
  for (const tier of LABEL_MATCH_TIERS) {
    const here = matches.filter((match) => match.tier === tier);
    if (here.length === 0) {
      continue;
    }
    const top = Math.max(...here.map((match) => STRENGTH_RANK[match.strength]));
    const strongest = here.filter((match) => STRENGTH_RANK[match.strength] === top);
    const [only] = strongest;
    return strongest.length === 1 && only !== undefined
      ? { kind: 'one', match: only }
      : { kind: 'several', matches: strongest };
  }
  return { kind: 'none' };
}

/** "Serial FDO2134X0AB → SW01 Core switch": a match as the reader lists it. */
export function describeLabelMatch(match: LabelMatch): string {
  return `${LABEL_MATCH_FIELD_LABELS[match.field]} ${match.value}`;
}

/** The field a form wants filled from a label, and what a reading gives it. */
export type FillField = 'serial' | 'mac' | 'cableId';

/**
 * The value a label gives one form field, or null when it gives none: a MAC
 * as colon pairs, a generated cable ID in its stored form, a serial from
 * after its key or, failing a key, the longest word that has a digit in it.
 */
export function fieldValue(reading: LabelReading, field: FillField): string | null {
  if (field === 'mac') {
    return reading.macs[0] ?? null;
  }
  if (field === 'cableId') {
    const [number] = reading.cableNumbers;
    if (number !== undefined) {
      return cableIdOf(number);
    }
  }
  const keyed = reading.tokens.find((token) => token.field === field);
  if (keyed !== undefined) {
    return keyed.text;
  }
  const bare = reading.tokens
    .filter((token) => token.field === null && !token.ignored && /\d/u.test(token.text))
    .toSorted((a, b) => b.text.length - a.text.length);
  return bare[0]?.text ?? null;
}

/** Every value worth asking the database about: tokens, MAC digits, cable IDs. */
export function readingProbes(reading: LabelReading): {
  readonly skeletons: readonly string[];
  readonly macDigits: readonly string[];
  readonly cableIds: readonly string[];
} {
  return {
    skeletons: [
      ...new Set(
        reading.tokens.filter((token) => !token.ignored).map((token) => skeleton(token.text)),
      ),
    ],
    macDigits: reading.macs.map((mac) => macHexDigits(mac)),
    cableIds: reading.cableNumbers.map((number) => cableIdOf(number)),
  };
}
