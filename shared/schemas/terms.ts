// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { dateSchema } from './common.ts';

// The terms a hosted service is offered under, and whether an organization has
// agreed to them. They are configuration (the TERMS Worker var, read by
// worker/env.ts against `termsConfigSchema`), not code: an installation that
// sets none, as every self-hosted one does, asks nobody to agree to anything.
// What the pages say lives on the public site; the app keeps only which
// version an organization agreed to, and the audit log who agreed and when.

/** An address somebody is sent to read: https, so it is the page it says it is. */
const pageUrlSchema = z.url({ protocol: /^https$/u, error: 'must be an https:// address' });

/** Where the terms, the data processing agreement, and the privacy policy are read. */
export const termsLinksSchema = z.object({
  termsUrl: pageUrlSchema,
  dpaUrl: pageUrlSchema,
  privacyUrl: pageUrlSchema,
});
export type TermsLinks = z.infer<typeof termsLinksSchema>;

/**
 * The TERMS var: the pages, and the day the version now in force is dated. A
 * later day is a new version, which every organization is told of.
 */
export const termsConfigSchema = z.extend(termsLinksSchema, { version: dateSchema });
export type TermsConfig = z.infer<typeof termsConfigSchema>;

/**
 * Where an organization stands with the terms:
 *   needed    it has never agreed to any version, so nothing can be changed yet
 *   changed   it agreed to an earlier version; it is told, and nothing is refused
 *   accepted  it agreed to the version in force
 */
export const TERMS_STATES = ['needed', 'changed', 'accepted'] as const;
export type TermsState = (typeof TERMS_STATES)[number];

/** The terms as GET /api/organization answers them, for an organization they are for. */
export const organizationTermsSchema = z.extend(termsConfigSchema, {
  state: z.enum(TERMS_STATES),
  /** The version it agreed to last, and when; null until it has. */
  acceptedVersion: z.nullable(z.string()),
  acceptedAt: z.nullable(z.string()),
});
export type OrganizationTerms = z.infer<typeof organizationTermsSchema>;

/**
 * POST /api/organization/terms: the version the person was shown. It is sent
 * back so that nobody agrees to a version that came into force while their
 * page was open.
 */
export const termsAcceptanceSchema = z.strictObject({ version: dateSchema });
export type TermsAcceptance = z.infer<typeof termsAcceptanceSchema>;

/**
 * Where agreement to `acceptedVersion` leaves an organization now that
 * `version` is in force. Versions are days, which sort as text; one later than
 * the version in force (the setting was put back) still counts as agreement.
 */
export function termsStateOf(acceptedVersion: string | null, version: string): TermsState {
  if (acceptedVersion === null) {
    return 'needed';
  }
  return acceptedVersion < version ? 'changed' : 'accepted';
}
