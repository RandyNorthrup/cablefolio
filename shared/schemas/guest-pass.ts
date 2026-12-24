// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  GUEST_EMAIL_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GUEST_PASS_MAX_DAYS,
  GUEST_PASS_MIN_DAYS,
  GUEST_PASS_PATH_PREFIX,
  GUEST_SCOPE_NOTE_MAX_LENGTH,
} from '../constants.ts';
import { idSchema, timestampSchema } from './common.ts';
import { type ShareState } from './share-link.ts';
import { emailSchema } from './user.ts';

// Time-limited guest contributor passes scoped to one property (migration 0136,
// SaaS Business tier). A subcontractor or site partner gets a revocable,
// expiring link to contribute field documentation on one property without an
// account, a paid seat, or access to any secret, invoice, or other property.
// Only the SHA-256 digest of the secret is stored; the URL is shown once at
// creation time.

export const GUEST_PASS_PERMISSIONS = ['photos_notes', 'capture'] as const;
export type GuestPassPermission = (typeof GUEST_PASS_PERMISSIONS)[number];
export const guestPassPermissionSchema = z.enum(GUEST_PASS_PERMISSIONS);

export const GUEST_PASS_PERMISSION_LABELS: Readonly<Record<GuestPassPermission, string>> = {
  photos_notes: 'Photos and notes',
  capture: 'Photos, notes, cable runs, and test/plan files',
};

/** Attachment kinds a `capture` guest pass may upload (never invoices or video/audio memos). */
export const GUEST_ALLOWED_ATTACHMENT_KINDS = ['test', 'plan', 'other'] as const;
export const guestAttachmentKindSchema = z.enum(GUEST_ALLOWED_ATTACHMENT_KINDS);

export const guestPassSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  prefix: z.string(),
  guestName: z.string(),
  guestEmail: z.string(),
  scopeNote: z.string(),
  permissions: guestPassPermissionSchema,
  createdBy: z.nullable(idSchema),
  createdByUsername: z.string(),
  createdByDisplayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  revokedAt: z.nullable(timestampSchema),
  revokedBy: z.nullable(idSchema),
  revokedByUsername: z.string(),
  lastUsedAt: z.nullable(timestampSchema),
  contributionCount: z.int().check(z.nonnegative()),
});
export type GuestPass = z.infer<typeof guestPassSchema>;

export const guestPassInputSchema = z.strictObject({
  guestName: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Name is required'),
      z.maxLength(GUEST_NAME_MAX_LENGTH, `At most ${String(GUEST_NAME_MAX_LENGTH)} characters`),
    ),
  guestEmail: emailSchema.check(z.maxLength(GUEST_EMAIL_MAX_LENGTH)),
  scopeNote: z.string().check(z.trim(), z.maxLength(GUEST_SCOPE_NOTE_MAX_LENGTH)),
  permissions: guestPassPermissionSchema,
  expiresInDays: z
    .int()
    .check(
      z.gte(GUEST_PASS_MIN_DAYS, `At least ${String(GUEST_PASS_MIN_DAYS)} day`),
      z.lte(GUEST_PASS_MAX_DAYS, `At most ${String(GUEST_PASS_MAX_DAYS)} days`),
    ),
});
export type GuestPassInput = z.infer<typeof guestPassInputSchema>;

export const guestPassListSchema = z.object({
  guests: z.array(guestPassSchema),
});

export const guestPassCreatedSchema = z.object({
  guest: guestPassSchema,
  url: z.string(),
});

/** Revocation always wins over expiry, matching `shareLinkState`. */
export function guestPassState(
  pass: Pick<GuestPass, 'revokedAt' | 'expiresAt'>,
  nowMs: number,
): ShareState {
  if (pass.revokedAt !== null) {
    return 'revoked';
  }
  return Date.parse(pass.expiresAt) <= nowMs ? 'expired' : 'live';
}

/** Public path for a guest contributor pass secret (`/share/guest/<secret>`). */
export function guestPassHref(secret: string): string {
  return `${GUEST_PASS_PATH_PREFIX}/${encodeURIComponent(secret)}`;
}

/** Concise audit/history label that never contains the bearer secret. */
export function describeGuestPass(pass: Pick<GuestPass, 'prefix' | 'guestName'>): string {
  return `${pass.prefix} · ${pass.guestName}`;
}

/** Clear provenance prefix stamped on notes, captions, and drops created by a guest. */
export function guestAttribution(
  pass: Pick<GuestPass, 'guestName' | 'prefix'>,
  text: string,
  maxLength: number,
): string {
  const tag = `[Guest: ${pass.guestName} (${pass.prefix})]`;
  const trimmed = text.trim();
  const combined = trimmed === '' ? tag : `${tag} ${trimmed}`;
  return combined.slice(0, maxLength);
}
