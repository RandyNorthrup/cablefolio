// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  MILLISECONDS_PER_SECOND,
  SHARE_DAY_SECONDS,
  SHARE_LABEL_MAX_LENGTH,
  SHARE_LINK_MAX_DAYS,
  SHARE_LINK_MIN_DAYS,
} from '../constants.ts';
import { idSchema, timestampSchema } from './common.ts';

// A read-only link to the HTML report of one property (migration 0036).
// The secret itself is never in this shape: it exists once, in the URL the
// create route answers with. What a manager sees afterwards is the prefix,
// the label, when it expires, and how often it has been opened.

export const shareLinkSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  /** The first characters of the secret, so a link can be recognized in a list. */
  prefix: z.string(),
  /** What the link is for, in the manager's words; may be empty. */
  label: z.string(),
  /** The account that made it, or null once that account is gone. */
  createdBy: z.nullable(idSchema),
  /** That account's name at the time, kept so the row still reads without it. */
  createdByUsername: z.string(),
  /**
   * The making account's display name as it is now ('' when none, or the account is gone):
   * name the person with `shownName`. Defaulted so a reply kept from before it
   * existed still reads.
   */
  createdByDisplayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  /** Always set: a share link without an end is not one. */
  expiresAt: timestampSchema,
  /** When a manager revoked it; the row stays so the audit trail keeps its subject. */
  revokedAt: z.nullable(timestampSchema),
  lastViewedAt: z.nullable(timestampSchema),
  viewCount: z.int(),
});
export type ShareLink = z.infer<typeof shareLinkSchema>;

export const shareLinkInputSchema = z.object({
  label: z.string().check(z.trim(), z.maxLength(SHARE_LABEL_MAX_LENGTH)),
  expiresInDays: z
    .int()
    .check(z.gte(SHARE_LINK_MIN_DAYS), z.lte(SHARE_LINK_MAX_DAYS, 'At most 30 days')),
});
export type ShareLinkInput = z.infer<typeof shareLinkInputSchema>;

export const shareLinkListSchema = z.object({ shares: z.array(shareLinkSchema) });

/**
 * What a create answers: the row, and the full URL with the secret in it.
 * The URL is shown once and never stored, so nothing can hand it out again.
 */
export const shareLinkCreatedSchema = z.object({ share: shareLinkSchema, url: z.string() });

export const sharesRevokedSchema = z.object({ revoked: z.int() });

/** Whether a link still opens, and if not, why. */
export const SHARE_STATES = ['live', 'revoked', 'expired'] as const;
export type ShareState = (typeof SHARE_STATES)[number];

/**
 * The state of a link at `now` (milliseconds). Revocation wins over
 * expiry: a link a manager took back reads as revoked even after its date
 * has passed. The Worker decides with this function and so does the page,
 * so a link the list calls live is exactly one the share route serves.
 */
export function shareLinkState(link: ShareLink, now: number): ShareState {
  if (link.revokedAt !== null) {
    return 'revoked';
  }
  return Date.parse(link.expiresAt) <= now ? 'expired' : 'live';
}

/** The moment a link created at `createdAt` (ISO) for `days` days stops working. */
export function shareExpiryFrom(createdAt: string, days: number): string {
  return new Date(
    Date.parse(createdAt) + days * SHARE_DAY_SECONDS * MILLISECONDS_PER_SECOND,
  ).toISOString();
}
