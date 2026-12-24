// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DANTE_FLOW_MAX_LENGTH,
  DANTE_IMPORT_MAX_ROWS,
  DANTE_META_MAX_LENGTH,
  DANTE_NAME_MAX_LENGTH,
  DANTE_NOTES_MAX_LENGTH,
} from './constants.ts';
import { csvFile } from './csv.ts';
import { idSchema, sortOrderSchema, timestampSchema } from './schemas/common.ts';

// Dante audio-over-IP routing tables (migration 0135): each row documents one
// transmitter channel -> receiver channel subscription on a property, entered
// manually or parsed from a Dante Controller preset XML (.xml) or spreadsheet
// CSV export. Zero external XML parser or DOM dependency so the exact same code
// runs in Node, jsdom, browsers, and Cloudflare Workers.

const requiredName = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(DANTE_NAME_MAX_LENGTH));
const metaText = z.string().check(z.trim(), z.maxLength(DANTE_META_MAX_LENGTH));
const flowText = z.string().check(z.trim(), z.maxLength(DANTE_FLOW_MAX_LENGTH));
const notesText = z.string().check(z.trim(), z.maxLength(DANTE_NOTES_MAX_LENGTH));

export const danteRouteSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  txDevice: z.string(),
  txChannel: z.string(),
  rxDevice: z.string(),
  rxChannel: z.string(),
  sampleRate: z.string(),
  encoding: z.string(),
  multicastFlow: z.string(),
  notes: z.string(),
  sortOrder: sortOrderSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type DanteRoute = z.infer<typeof danteRouteSchema>;

const danteFields = {
  txDevice: requiredName,
  txChannel: requiredName,
  rxDevice: requiredName,
  rxChannel: requiredName,
  sampleRate: metaText,
  encoding: metaText,
  multicastFlow: flowText,
  notes: notesText,
};

export const danteRouteInputSchema = z.strictObject({
  ...danteFields,
  sampleRate: z._default(danteFields.sampleRate, ''),
  encoding: z._default(danteFields.encoding, ''),
  multicastFlow: z._default(danteFields.multicastFlow, ''),
  notes: z._default(danteFields.notes, ''),
});
export type DanteRouteInput = z.infer<typeof danteRouteInputSchema>;

export const danteRoutePatchSchema = z.partial(z.strictObject(danteFields));
export type DanteRoutePatch = z.infer<typeof danteRoutePatchSchema>;

export const danteRouteListSchema = z.object({
  routes: z.array(danteRouteSchema),
});

export const danteRouteEnvelopeSchema = z.object({
  route: danteRouteSchema,
});

export const danteImportInputSchema = z.strictObject({
  routes: z
    .array(danteRouteInputSchema)
    .check(
      z.minLength(1, 'Include at least one Dante route'),
      z.maxLength(
        DANTE_IMPORT_MAX_ROWS,
        `At most ${String(DANTE_IMPORT_MAX_ROWS)} routes per import`,
      ),
    ),
  replace: z._default(z.boolean(), false),
});
export type DanteImportInput = z.infer<typeof danteImportInputSchema>;

export const danteImportResultSchema = z.object({
  imported: z.int(),
  replaced: z.int(),
  routes: z.array(danteRouteSchema),
});
export type DanteImportResult = z.infer<typeof danteImportResultSchema>;

/** One-line description for history logs ("SHURE-1 / Ch 1 → DSP-1 / Mic 1"). */
export function describeDanteRoute(
  route: Pick<DanteRoute, 'txDevice' | 'txChannel' | 'rxDevice' | 'rxChannel'>,
): string {
  return `${route.txDevice} / ${route.txChannel} → ${route.rxDevice} / ${route.rxChannel}`;
}

/** High-level matrix counts shown in the summary bar on the property page. */
export interface DanteSummary {
  readonly routes: number;
  readonly txDevices: number;
  readonly rxDevices: number;
  readonly multicast: number;
}

export function summarizeDanteRoutes(
  routes: readonly Pick<DanteRoute, 'txDevice' | 'rxDevice' | 'multicastFlow'>[],
): DanteSummary {
  const tx = new Set<string>();
  const rx = new Set<string>();
  let multicast = 0;
  for (const route of routes) {
    tx.add(route.txDevice.toLowerCase());
    rx.add(route.rxDevice.toLowerCase());
    if (route.multicastFlow.trim() !== '') {
      multicast += 1;
    }
  }
  return { routes: routes.length, txDevices: tx.size, rxDevices: rx.size, multicast };
}

/** Outcome of parsing a Dante Controller preset XML or routing CSV. */
export interface ParsedDanteImport {
  readonly format: 'xml' | 'csv';
  readonly presetName: string;
  readonly routes: readonly DanteRouteInput[];
  readonly unsubscribed: number;
  readonly warnings: readonly string[];
}

const HEX_RADIX = 16;
const DECIMAL_RADIX = 10;
const HZ_PER_KHZ = 1000;
const MAX_UNICODE_SCALAR = 0x10_ff_ff;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXmlEntities(raw: string): string {
  return raw.replaceAll(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (match, token: string) => {
    if (token.startsWith('#x') || token.startsWith('#X')) {
      const code = Number.parseInt(token.slice(2), HEX_RADIX);
      return Number.isInteger(code) && code >= 0 && code <= MAX_UNICODE_SCALAR
        ? String.fromCodePoint(code)
        : match;
    }
    if (token.startsWith('#')) {
      const code = Number.parseInt(token.slice(1), DECIMAL_RADIX);
      return Number.isInteger(code) && code >= 0 && code <= MAX_UNICODE_SCALAR
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[token.toLowerCase()] ?? match;
  });
}

/** Linear-time extractor for non-nested `<tag ...>inner</tag>` blocks (no regex backtracking). */
function tagBlocks(
  source: string,
  tag: string,
): { readonly open: string; readonly body: string }[] {
  const lower = source.toLowerCase();
  const openPrefix = `<${tag.toLowerCase()}`;
  const closeToken = `</${tag.toLowerCase()}>`;
  const results: { open: string; body: string }[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = lower.indexOf(openPrefix, cursor);
    if (start === -1) {
      break;
    }
    const afterName = source.charAt(start + openPrefix.length);
    if (afterName !== '>' && afterName !== '/' && !/\s/u.test(afterName)) {
      cursor = start + openPrefix.length;
      continue;
    }
    const openEnd = source.indexOf('>', start + openPrefix.length);
    if (openEnd === -1) {
      break;
    }
    if (source.charAt(openEnd - 1) === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const close = lower.indexOf(closeToken, openEnd + 1);
    if (close === -1) {
      break;
    }
    results.push({
      open: source.slice(start, openEnd + 1),
      body: source.slice(openEnd + 1, close),
    });
    cursor = close + closeToken.length;
  }
  return results;
}

function firstTagText(source: string, tag: string): string {
  const block = tagBlocks(source, tag)[0];
  if (block === undefined) {
    return '';
  }
  return decodeXmlEntities(block.body.replaceAll(/<[^>]*>/gu, '')).trim();
}

function attrValue(openTag: string, name: string): string {
  const match = new RegExp(String.raw`\b${name}\s*=\s*(?:"([^"]*)"|'([^']*)')`, 'iu').exec(openTag);
  return decodeXmlEntities(match?.[1] ?? match?.[2] ?? '').trim();
}

function formatSampleRate(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return '';
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= HZ_PER_KHZ) {
    const khz = numeric / HZ_PER_KHZ;
    return `${String(Number.isInteger(khz) ? khz : Number(khz.toFixed(1)))} kHz`;
  }
  return trimmed.slice(0, DANTE_META_MAX_LENGTH);
}

function formatEncoding(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return '';
  }
  if (/^\d{2}$/u.test(trimmed)) {
    return `PCM ${trimmed}`;
  }
  return trimmed.slice(0, DANTE_META_MAX_LENGTH);
}

function stripXmlComments(xml: string): string {
  let out = '';
  let cursor = 0;
  while (cursor < xml.length) {
    const start = xml.indexOf('<!--', cursor);
    if (start === -1) {
      out += xml.slice(cursor);
      break;
    }
    out += xml.slice(cursor, start);
    const end = xml.indexOf('-->', start + '<!--'.length);
    if (end === -1) {
      break;
    }
    cursor = end + '-->'.length;
  }
  return out;
}

/**
 * Parse an Audinate Dante Controller Preset XML (`.xml`) into TX -> RX routes.
 * Reads `<device>` `<name>`, optional `<samplerate>` / `<encoding>`, and every
 * `<rxchannel>` carrying `<subscribed_device>` and `<subscribed_channel>`.
 */
export function parseDantePresetXml(xml: string): ParsedDanteImport {
  const clean = stripXmlComments(xml);
  const warnings: string[] = [];
  const routes: DanteRouteInput[] = [];
  let unsubscribed = 0;

  const presetBlock = tagBlocks(clean, 'preset')[0];
  const presetHeader = presetBlock === undefined ? clean : presetBlock.body;
  const firstDeviceAt = presetHeader.toLowerCase().indexOf('<device');
  const presetName = firstTagText(
    firstDeviceAt === -1 ? presetHeader : presetHeader.slice(0, firstDeviceAt),
    'name',
  );

  const devices = tagBlocks(clean, 'device');
  if (devices.length === 0) {
    warnings.push('No <device> elements found in this Dante preset XML');
    return { format: 'xml', presetName, routes, unsubscribed, warnings };
  }

  for (const device of devices) {
    const rxStart = device.body.toLowerCase().indexOf('<rxchannel');
    const txStart = device.body.toLowerCase().indexOf('<txchannel');
    const cutCandidates = [rxStart, txStart].filter((index) => index >= 0);
    const headerCut = cutCandidates.length === 0 ? device.body.length : Math.min(...cutCandidates);
    const devHeader = device.body.slice(0, headerCut);
    const rxDevice = firstTagText(devHeader, 'name');
    if (rxDevice === '') {
      warnings.push('Skipped a <device> element without a <name>');
      continue;
    }
    const sampleRate = formatSampleRate(firstTagText(devHeader, 'samplerate'));
    const encoding = formatEncoding(firstTagText(devHeader, 'encoding'));

    for (const rx of tagBlocks(device.body, 'rxchannel')) {
      const txDevice = firstTagText(rx.body, 'subscribed_device');
      const txChannel = firstTagText(rx.body, 'subscribed_channel');
      if (txDevice === '' || txChannel === '') {
        unsubscribed += 1;
        continue;
      }
      const danteId = attrValue(rx.open, 'danteId');
      const rxChannel =
        firstTagText(rx.body, 'name') ||
        firstTagText(rx.body, 'label') ||
        (danteId === '' ? '' : `Ch ${danteId}`);
      if (rxChannel === '') {
        warnings.push(`Skipped subscription on ${rxDevice} with no channel name or danteId`);
        continue;
      }
      routes.push({
        txDevice: txDevice.slice(0, DANTE_NAME_MAX_LENGTH),
        txChannel: txChannel.slice(0, DANTE_NAME_MAX_LENGTH),
        rxDevice: rxDevice.slice(0, DANTE_NAME_MAX_LENGTH),
        rxChannel: rxChannel.slice(0, DANTE_NAME_MAX_LENGTH),
        sampleRate,
        encoding,
        multicastFlow: '',
        notes: '',
      });
    }
  }

  return { format: 'xml', presetName, routes, unsubscribed, warnings };
}

function splitDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source.charAt(i);
    if (quoted) {
      if (ch === '"' && source.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
      continue;
    }
    switch (ch) {
      case '"': {
        quoted = true;
        break;
      }
      case delimiter: {
        row.push(cell.trim());
        cell = '';
        break;
      }
      case '\r':
      case '\n': {
        if (ch === '\r' && source.charAt(i + 1) === '\n') {
          i += 1;
        }
        row.push(cell.trim());
        if (row.some((value) => value !== '')) {
          rows.push(row);
        }
        row = [];
        cell = '';
        break;
      }
      default: {
        cell += ch;
        break;
      }
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value !== '')) {
    rows.push(row);
  }
  return rows;
}

function foldCol(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, ' ')
    .trim();
}

const CSV_COLUMN_ALIASES: Readonly<Record<keyof DanteRouteInput, readonly string[]>> = {
  txDevice: [
    'tx device',
    'transmitter',
    'transmitter device',
    'source device',
    'from device',
    'tx',
  ],
  txChannel: ['tx channel', 'transmitter channel', 'source channel', 'from channel', 'tx ch'],
  rxDevice: ['rx device', 'receiver', 'receiver device', 'destination device', 'to device', 'rx'],
  rxChannel: ['rx channel', 'receiver channel', 'destination channel', 'to channel', 'rx ch'],
  sampleRate: ['sample rate', 'samplerate', 'rate', 'khz'],
  encoding: ['encoding', 'bit depth', 'pcm', 'format'],
  multicastFlow: ['multicast flow', 'multicast', 'flow'],
  notes: ['notes', 'note', 'description', 'comments'],
};

/** Parse a CSV or TSV Dante routing table using header auto-detection. */
export function parseDanteCsv(text: string): ParsedDanteImport {
  const firstLine = text.split(/\r?\n/u, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows = splitDelimited(text, delimiter);
  const warnings: string[] = [];
  const header = rows[0];
  if (header === undefined || rows.length < 2) {
    warnings.push('Include a header row and at least one routing row');
    return { format: 'csv', presetName: '', routes: [], unsubscribed: 0, warnings };
  }
  const folded = header.map((col) => foldCol(col));
  const indexOf = (field: keyof DanteRouteInput): number =>
    folded.findIndex((col) => CSV_COLUMN_ALIASES[field].includes(col));

  const txDevCol = indexOf('txDevice');
  const txChCol = indexOf('txChannel');
  const rxDevCol = indexOf('rxDevice');
  const rxChCol = indexOf('rxChannel');
  if (txDevCol === -1 || txChCol === -1 || rxDevCol === -1 || rxChCol === -1) {
    warnings.push('Columns required: TX Device, TX Channel, RX Device, and RX Channel');
    return { format: 'csv', presetName: '', routes: [], unsubscribed: 0, warnings };
  }
  const rateCol = indexOf('sampleRate');
  const encCol = indexOf('encoding');
  const flowCol = indexOf('multicastFlow');
  const notesCol = indexOf('notes');

  const routes: DanteRouteInput[] = [];
  let unsubscribed = 0;
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex] ?? [];
    const txDevice = (cells[txDevCol] ?? '').trim();
    const txChannel = (cells[txChCol] ?? '').trim();
    const rxDevice = (cells[rxDevCol] ?? '').trim();
    const rxChannel = (cells[rxChCol] ?? '').trim();
    if (rxDevice !== '' && rxChannel !== '' && txDevice === '' && txChannel === '') {
      unsubscribed += 1;
      continue;
    }
    if (txDevice === '' || txChannel === '' || rxDevice === '' || rxChannel === '') {
      warnings.push(
        `Row ${String(rowIndex + 1)} is missing a TX or RX device/channel and was skipped`,
      );
      continue;
    }
    routes.push({
      txDevice: txDevice.slice(0, DANTE_NAME_MAX_LENGTH),
      txChannel: txChannel.slice(0, DANTE_NAME_MAX_LENGTH),
      rxDevice: rxDevice.slice(0, DANTE_NAME_MAX_LENGTH),
      rxChannel: rxChannel.slice(0, DANTE_NAME_MAX_LENGTH),
      sampleRate: rateCol === -1 ? '' : formatSampleRate(cells[rateCol] ?? ''),
      encoding: encCol === -1 ? '' : formatEncoding(cells[encCol] ?? ''),
      multicastFlow:
        flowCol === -1 ? '' : (cells[flowCol] ?? '').trim().slice(0, DANTE_FLOW_MAX_LENGTH),
      notes: notesCol === -1 ? '' : (cells[notesCol] ?? '').trim().slice(0, DANTE_NOTES_MAX_LENGTH),
    });
  }
  return { format: 'csv', presetName: '', routes, unsubscribed, warnings };
}

/** Auto-detect Dante Controller preset XML vs CSV/TSV routing sheet. */
export function parseDanteImport(text: string): ParsedDanteImport {
  const trimmed = text.replace(/^\uFEFF/u, '').trimStart();
  return trimmed.startsWith('<') ? parseDantePresetXml(text) : parseDanteCsv(text);
}

const DANTE_CSV_HEADER = [
  'TX Device',
  'TX Channel',
  'RX Device',
  'RX Channel',
  'Sample Rate',
  'Encoding',
  'Multicast Flow',
  'Notes',
] as const;

/** Formula-safe UTF-8 BOM CSV export of a property's Dante routing table. */
export function buildDanteCsv(routes: readonly DanteRouteInput[]): string {
  return csvFile(
    DANTE_CSV_HEADER,
    routes.map((route) => [
      route.txDevice,
      route.txChannel,
      route.rxDevice,
      route.rxChannel,
      route.sampleRate,
      route.encoding,
      route.multicastFlow,
      route.notes,
    ]),
  );
}

/** Download filename derived from the property name. */
export function danteCsvFileName(propertyName: string): string {
  const slug = propertyName
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '');
  return `${slug === '' ? 'property' : slug}-dante-routing.csv`;
}
