// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  REPORT_COMPANY_MAX_LENGTH,
  REPORT_COVER_MAX_LENGTH,
  REPORT_FOOTER_MAX_LENGTH,
} from './constants.ts';
import { commonRecord } from './i18n/index.ts';
import { listQuery, parseList } from './table-columns.ts';

// Report branding and sections (migration 0064). One account-wide setting: the
// company name and logo on every report, a cover line, a footer line, and which
// sections a report includes by default. A download may choose its sections for
// itself with `?sections=a,b` (the report page, the PDF, and the Word document
// alike); the settings are what a download gets when it names none. The client
// audience (a share link, the portal) still leaves out what it always left out,
// whatever is chosen here.

/** Every section a report can include, in the order the settings page lists them. */
export const REPORT_SECTIONS = [
  'contacts',
  'photos',
  'topology',
  'wiring',
  'cabling',
  'panels',
  'plans',
  'floorPlans',
  'vlans',
  'links',
  'power',
  'notes',
  'files',
  'checklists',
  'workOrders',
  'records',
  'inventory',
  'annotations',
  'service',
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];
export const reportSectionSchema = z.enum(REPORT_SECTIONS);

export const REPORT_SECTION_LABELS: Readonly<Record<ReportSection, string>> = commonRecord({
  contacts: 'label.report_section.contacts',
  photos: 'label.report_section.photos',
  topology: 'label.report_section.topology',
  wiring: 'label.report_section.wiring',
  cabling: 'label.report_section.cabling',
  panels: 'label.report_section.panels',
  plans: 'label.report_section.plans',
  floorPlans: 'label.report_section.floorplans',
  vlans: 'label.report_section.vlans',
  links: 'label.report_section.links',
  power: 'label.report_section.power',
  notes: 'label.report_section.notes',
  files: 'label.report_section.files',
  checklists: 'label.report_section.checklists',
  workOrders: 'label.report_section.workorders',
  records: 'label.report_section.records',
  inventory: 'label.report_section.inventory',
  annotations: 'label.report_section.annotations',
  service: 'label.report_section.service',
});

/** Which sections a report includes: every key present, true unless turned off. */
export type ReportSectionSet = Readonly<Record<ReportSection, boolean>>;

export const EVERY_SECTION: ReportSectionSet = Object.fromEntries(
  REPORT_SECTIONS.map((section) => [section, true]),
) as Record<ReportSection, boolean>;

/** The stored section defaults: any subset of keys, each a boolean; a key absent is on. */
export const reportSectionsSchema = z.partialRecord(reportSectionSchema, z.boolean());
export type ReportSectionDefaults = z.infer<typeof reportSectionsSchema>;

export const reportSettingsSchema = z.object({
  company: z.string(),
  cover: z.string(),
  footer: z.string(),
  /** When the logo last changed, or null without one; the app keys its cache on it. */
  logoUpdatedAt: z.nullable(z.string()),
  sections: reportSectionsSchema,
});
export type ReportSettings = z.infer<typeof reportSettingsSchema>;

/** A bounded line of the branding, and the message that names its bound. */
function brandingLine(what: string, maxLength: number) {
  return z
    .string()
    .check(
      z.trim(),
      z.maxLength(maxLength, `The ${what} is at most ${String(maxLength)} characters`),
    );
}

export const reportSettingsInputSchema = z.strictObject({
  company: brandingLine('company name', REPORT_COMPANY_MAX_LENGTH),
  cover: brandingLine('cover line', REPORT_COVER_MAX_LENGTH),
  footer: brandingLine('footer line', REPORT_FOOTER_MAX_LENGTH),
  sections: z._default(reportSectionsSchema, {}),
});
export type ReportSettingsInput = z.infer<typeof reportSettingsInputSchema>;

/** The stored defaults as a full set: every section, on unless turned off. */
export function sectionDefaults(stored: ReportSectionDefaults): ReportSectionSet {
  return Object.fromEntries(
    REPORT_SECTIONS.map((section) => [section, stored[section] ?? true]),
  ) as Record<ReportSection, boolean>;
}

/**
 * The sections one download includes: the ones it names, or the defaults
 * when it names none.
 */
export function sectionsFor(
  defaults: ReportSectionSet,
  chosen: readonly ReportSection[] | null,
): ReportSectionSet {
  if (chosen === null || chosen.length === 0) {
    return defaults;
  }
  return Object.fromEntries(
    REPORT_SECTIONS.map((section) => [section, chosen.includes(section)]),
  ) as Record<ReportSection, boolean>;
}

export const SECTIONS_PARAM = 'sections';

export class UnknownSectionError extends Error {
  readonly section: string;

  constructor(section: string) {
    super(`No such report section: ${section}`);
    this.name = 'UnknownSectionError';
    this.section = section;
  }
}

/** The `sections` query value as section keys, null when absent; a name that is not one throws. */
export function parseSections(raw?: string | null): ReportSection[] | null {
  const names = parseList(raw);
  if (names === null) {
    return null;
  }
  return names.map((name) => {
    const parsed = z.safeParse(reportSectionSchema, name);
    if (!parsed.success) {
      throw new UnknownSectionError(name);
    }
    return parsed.data;
  });
}

/** `sections=a,b` for a link, or '' for the settings' defaults. */
export function sectionsQuery(chosen: readonly ReportSection[] | null): string {
  return listQuery(SECTIONS_PARAM, chosen);
}

/** The section keys a set has on, for a link or a picker. */
export function sectionsOn(set: ReportSectionSet): ReportSection[] {
  return REPORT_SECTIONS.filter((section) => set[section]);
}
