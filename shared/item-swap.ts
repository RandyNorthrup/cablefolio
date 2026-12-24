// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { portCapacity } from './connections.ts';
import { readLabel } from './label-match.ts';
import { formatMac, macHexDigits } from './network.ts';
import { vendorForMac } from './oui.ts';
import { plural } from './plural.ts';
import type { ExtraMac, Item } from './schemas/item.ts';

// Device replacement helpers: parse a scanned or pasted box sticker into
// candidate make/model/serial/MAC values for confirmation, build a swap seed
// that keeps identity/place/IP/port-labels while clearing the outgoing unit's
// hardware identifiers, and summarize both what stays and what changed. Nothing
// writes automatically — the UI waits for an explicit Apply.

export interface ParsedBoxLabel {
  readonly make: string;
  readonly model: string;
  readonly serial: string;
  readonly macAddress: string;
  readonly extraMacs: readonly string[];
  /** Vendor inferred from the primary MAC prefix when no explicit make was read. */
  readonly suggestedMake: string | null;
  readonly hasAny: boolean;
}

export interface SwapFact {
  readonly label: string;
  readonly value: string;
}

const MIN_BARE_SERIAL_LEN = 5;
const YEAR_DIGITS = 4;
const JSON_KEYS = {
  make: ['make', 'brand', 'vendor', 'manufacturer', 'mfr'],
  model: ['model', 'mn', 'modelnumber', 'model_number', 'pid', 'pn', 'partnumber', 'part_number'],
  serial: ['serial', 'sn', 'serialnumber', 'serial_number', 'servicetag', 'service_tag'],
  mac: ['mac', 'macaddress', 'mac_address', 'hwaddr', 'mac1', 'ethmac'],
} as const;

const MAKE_KEY =
  /(?:^|[\s;,|])(?:MAKE|BRAND|VENDOR|MFR|MANUFACTURER)\s*(?::|=|#|\s)\s*([^\r\n;,|]+)/iu;
const MODEL_KEY =
  /(?:^|[\s;,|])(?:MODEL(?:\s*(?:NO|NUMBER|#))?|M\/N|MN|PID|P\/N|PN|PART(?:\s*(?:NO|NUMBER|#))?)\s*(?::|=|#|\s)\s*([A-Z0-9][A-Z0-9._/+ -]{0,48})/iu;
const SERIAL_KEY =
  /(?:^|[\s;,|])(?:S\/N|SN|SER(?:IAL)?\.?\s*(?:NO|NUMBER|#)?\.?|SERVICE\s*TAG)\s*(?::|=|#|\s)\s*([A-Z0-9][A-Z0-9._/-]{2,48})/iu;

const STOP_AT_NEXT_KEY =
  /\s+(?:MAKE|BRAND|VENDOR|MFR|MODEL|M\/N|MN|PID|P\/N|PN|S\/N|SN|SER(?:IAL)?|MAC|HW\s*ADDR|IP|FCC|REV|HW|DATE|QTY)\b/iu;

function trimBeforeNextKey(value: string): string {
  const cut = STOP_AT_NEXT_KEY.exec(value);
  const head = cut === null ? value : value.slice(0, cut.index);
  return head.trim().replaceAll(/^[#:=\s]+|[\s;,|]+$/gu, '');
}

function readJsonField(record: Readonly<Record<string, unknown>>, keys: readonly string[]): string {
  for (const [key, value] of Object.entries(record)) {
    const normalized = key.toLowerCase().replaceAll(/[^a-z0-9_]/gu, '');
    if (keys.includes(normalized) && typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return '';
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJsonLabel(raw: string): ParsedBoxLabel | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) {
    return null;
  }
  const make = readJsonField(parsed, JSON_KEYS.make);
  const model = readJsonField(parsed, JSON_KEYS.model);
  const serial = readJsonField(parsed, JSON_KEYS.serial);
  const rawMac = readJsonField(parsed, JSON_KEYS.mac);
  const reading = readLabel(rawMac === '' ? trimmed : rawMac);
  const primaryMac = reading.macs[0] ?? (rawMac === '' ? '' : (formatMac(rawMac) ?? ''));
  const extraMacs = reading.macs.filter(
    (entry) => primaryMac !== '' && macHexDigits(entry) !== macHexDigits(primaryMac),
  );
  const suggestedMake = make === '' && primaryMac !== '' ? vendorForMac(primaryMac) : null;
  return {
    make,
    model,
    serial,
    macAddress: primaryMac,
    extraMacs,
    suggestedMake,
    hasAny: make !== '' || model !== '' || serial !== '' || primaryMac !== '',
  };
}

function isSameAsMac(token: string, macDigits: ReadonlySet<string>): boolean {
  const digits = macHexDigits(token);
  return digits.length > 0 && macDigits.has(digits);
}

/**
 * Extract replacement hardware fields from a scanned barcode, QR/JSON payload,
 * or multi-line OCR text off a device box sticker. Reuses `readLabel` for
 * confusable-tolerant MAC extraction and `vendorForMac` for optional OUI lookup.
 */
export function parseBoxLabel(raw: string): ParsedBoxLabel {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return {
      make: '',
      model: '',
      serial: '',
      macAddress: '',
      extraMacs: [],
      suggestedMake: null,
      hasAny: false,
    };
  }
  const json = tryParseJsonLabel(trimmed);
  if (json !== null) {
    return json;
  }

  const reading = readLabel(trimmed);
  const macAddress = reading.macs[0] ?? '';
  const macDigitSet = new Set(reading.macs.map((entry) => macHexDigits(entry)));
  const extraMacs = reading.macs.slice(1);

  const makeMatch = MAKE_KEY.exec(trimmed);
  const modelMatch = MODEL_KEY.exec(trimmed);
  const serialMatch = SERIAL_KEY.exec(trimmed);

  const make = makeMatch?.[1] === undefined ? '' : trimBeforeNextKey(makeMatch[1]);
  const model = modelMatch?.[1] === undefined ? '' : trimBeforeNextKey(modelMatch[1]);
  let serial = serialMatch?.[1] === undefined ? '' : trimBeforeNextKey(serialMatch[1]);

  // Bare barcode read or unkeyed sticker line: accept a single-value serial with a digit
  // when it is not already claimed as a MAC or the model number.
  if (serial === '' && make === '' && model === '' && !/[\r\n]/u.test(trimmed)) {
    const cleaned = trimmed.replaceAll(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/gu, '');
    if (
      cleaned.length >= MIN_BARE_SERIAL_LEN &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(cleaned) &&
      /\d/u.test(cleaned) &&
      !isSameAsMac(cleaned, macDigitSet)
    ) {
      serial = cleaned;
    }
  } else if (serial === '') {
    const modelUpper = model.toUpperCase();
    const candidate = reading.tokens
      .filter(
        (token) =>
          token.field === null &&
          !token.ignored &&
          token.text.length >= MIN_BARE_SERIAL_LEN &&
          /\d/u.test(token.text) &&
          token.text !== modelUpper &&
          !isSameAsMac(token.text, macDigitSet),
      )
      .toSorted((a, b) => b.text.length - a.text.length)[0];
    if (candidate !== undefined) {
      serial = candidate.text;
    }
  }

  const suggestedMake = make === '' && macAddress !== '' ? vendorForMac(macAddress) : null;
  return {
    make,
    model,
    serial,
    macAddress,
    extraMacs,
    suggestedMake,
    hasAny: make !== '' || model !== '' || serial !== '' || macAddress !== '',
  };
}

/** Today's calendar day (`YYYY-MM-DD`) in local time, matching `<input type="date">`. */
export function localTodayIso(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(YEAR_DIGITS, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Prepare the initial item draft for swapping hardware in place: keeps name,
 * short ID, placement, IP address, port count/labels, details, and custom
 * fields; clears the outgoing unit's make, model, serial, MACs, and firmware;
 * stamps `installedOn` to `today` and `status` to `'installed'`.
 */
export function buildSwapSeed(item: Item, today: string): Item {
  return {
    ...item,
    make: '',
    model: '',
    serial: '',
    macAddress: '',
    extraMacs: [],
    firmware: '',
    status: 'installed',
    installedOn: today,
    decommissionedOn: null,
  };
}

/** Overlay confirmed box-label fields onto a swap draft without touching preserved network fields. */
export function applyBoxLabelToItem(
  seed: Item,
  parsed: ParsedBoxLabel,
  useSuggestedMake: boolean,
): Item {
  const nextMake =
    parsed.make === '' ? (useSuggestedMake ? (parsed.suggestedMake ?? '') : '') : parsed.make;
  const mergedExtras: ExtraMac[] =
    parsed.extraMacs.length > 0
      ? parsed.extraMacs.map((mac) => ({ mac, label: '' }))
      : [...seed.extraMacs];
  return {
    ...seed,
    make: nextMake === '' ? seed.make : nextMake,
    model: parsed.model === '' ? seed.model : parsed.model,
    serial: parsed.serial === '' ? seed.serial : parsed.serial,
    macAddress: parsed.macAddress === '' ? seed.macAddress : parsed.macAddress,
    extraMacs: mergedExtras,
  };
}

/** Concise one-line hardware summary for before/after swap receipts. */
export function hardwareFingerprint(
  item: Pick<Item, 'make' | 'model' | 'serial' | 'macAddress'>,
): string {
  const makeModel = [item.make.trim(), item.model.trim()].filter((part) => part !== '').join(' ');
  const parts: string[] = [];
  if (makeModel !== '') {
    parts.push(makeModel);
  }
  if (item.serial.trim() !== '') {
    parts.push(`S/N ${item.serial.trim()}`);
  }
  if (item.macAddress.trim() !== '') {
    parts.push(`MAC ${item.macAddress.trim()}`);
  }
  return parts.length === 0 ? 'No hardware details recorded' : parts.join(' · ');
}

function labeledPortCount(item: Item): number {
  const raw = item.details['ports'];
  if (!Array.isArray(raw)) {
    return 0;
  }
  let count = 0;
  for (const entry of raw) {
    if (isPlainRecord(entry)) {
      const label = entry['label'];
      if (typeof label === 'string' && label.trim() !== '') {
        count += 1;
      }
    }
  }
  return count;
}

/** What a hardware replacement keeps on the record, read out before saving. */
export function preservedSwapFacts(
  item: Item,
  place: string,
  linkCount: number,
  feedCount: number,
): SwapFact[] {
  const facts: SwapFact[] = [
    { label: 'Name', value: item.name },
    { label: 'Place', value: place === '' ? 'Current location' : place },
    { label: 'IP address', value: item.ipAddress.trim() === '' ? 'None recorded' : item.ipAddress },
  ];
  const capacity = portCapacity(item);
  if (capacity !== null) {
    const labeled = labeledPortCount(item);
    facts.push({
      label: 'Ports',
      value:
        labeled > 0
          ? `${plural(capacity, 'port', 'ports')} (${String(labeled)} labeled)`
          : plural(capacity, 'port', 'ports'),
    });
  }
  facts.push({
    label: 'Links',
    value: linkCount === 0 ? 'None' : `${plural(linkCount, 'link', 'links')} kept if ports fit`,
  });
  if (feedCount > 0) {
    facts.push({
      label: 'Power feeds',
      value: `${plural(feedCount, 'feed', 'feeds')} kept if outlets fit`,
    });
  }
  return facts;
}
