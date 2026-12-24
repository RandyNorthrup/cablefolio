// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { commonRecord } from './i18n/index.ts';
// Where an import really came from, read from what the import carries rather
// than from the source its request names (importing from IT Glue, Hudu, or
// Passportal is a paid plan's; the password managers — 1Password, Bitwarden,
// Keeper, LastPass — and any spreadsheet are every plan's). The browser reads
// the file and sends rows (src/import); the Worker cannot see the file itself,
// so it reads the two things a competitor's importer always leaves behind:
//   - the file's own columns, which the import pages send beside the rows:
//     an IT Glue, Hudu, or Passportal export has columns no spreadsheet or
//     network tool writes, whichever importer the person picked to read it;
//   - a migration row's refs and links (`itglue:configuration:512`,
//     `hudu:asset:9`), which those importers write to tie their rows
//     together across chunks, and nothing else writes (Passportal's
//     password export ties nothing, so it writes none).
// `foldHeader` is the one way a column's name is compared, here and in the
// browser's column presets (src/import/mapping.ts reads it from here).

/** The documentation products whose exports are the `competitor_imports` feature. */
export type CompetitorProduct = 'itglue' | 'hudu' | 'passportal';

/** "IP Address", "ipAddress", "ip_address" → "ip address": header names as the presets list them. */
export function foldHeader(header: string): string {
  return header
    .replaceAll(/([a-z\d])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .replaceAll(/[^a-z\d]+/gu, ' ')
    .trim();
}

/**
 * The columns that mark one product's export: every group must have one of
 * its names among the file's columns. IT Glue and Hudu have two shapes each —
 * a configurations or assets export, and a passwords export — and Passportal,
 * a password manager first, one: its passwords export.
 */
const MARKS: Readonly<Record<CompetitorProduct, readonly (readonly (readonly string[])[])[]>> = {
  // IT Glue configurations (CSV, or the API's JSON attributes) name a
  // configuration type and the organization; its passwords.csv names the
  // resource each password belongs to.
  itglue: [
    [
      ['configuration type', 'configuration type name'],
      ['organization', 'organization name'],
    ],
    [['resource type'], ['resource id']],
  ],
  // Hudu assets name their "primary" facts and their layout or company; its
  // passwords export names what each password is attached to.
  hudu: [
    [
      ['primary serial', 'primary mac', 'primary manufacturer', 'primary model'],
      ['asset layout', 'asset layout name', 'asset type', 'company', 'company name'],
    ],
    [['passwordable type'], ['passwordable id']],
  ],
  // Passportal's credential export names each row's own Passportal id.
  passportal: [[['passportal id']]],
};

const PRODUCTS: readonly CompetitorProduct[] = ['itglue', 'hudu', 'passportal'];

/** The product whose export a file with these columns is, or null for any other file. */
export function competitorOfColumns(columns: readonly string[]): CompetitorProduct | null {
  const folded = new Set(columns.map((column) => foldHeader(column)));
  return (
    PRODUCTS.find((product) =>
      MARKS[product].some((shape) =>
        shape.every((names) => names.some((name) => folded.has(name))),
      ),
    ) ?? null
  );
}

/** The product a migration row's ref or link names (`itglue:…`, `hudu:…`), or null. */
export function competitorOfRef(ref: string): CompetitorProduct | null {
  return PRODUCTS.find((product) => ref.startsWith(`${product}:`)) ?? null;
}

/**
 * The product an importer reads (a device import's `itglue`, a migration's
 * `itglue-export`, `hudu-passwords`, or `passportal-csv` …), or null for one
 * that reads none of them.
 */
export function competitorOfSource(source: string): CompetitorProduct | null {
  return PRODUCTS.find((product) => source === product || source.startsWith(`${product}-`)) ?? null;
}

/** Each product as a refusal names it. */
export const COMPETITOR_LABELS: Readonly<Record<CompetitorProduct, string>> = commonRecord({
  itglue: 'label.competitor.itglue',
  hudu: 'label.competitor.hudu',
  passportal: 'label.competitor.passportal',
});
