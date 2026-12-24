// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SIGNOFF_NAME_MAX_LENGTH,
  SIGNOFF_REOPEN_REASON_MAX_LENGTH,
  SIGNOFF_ROLE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';
import { photoContentTypeSchema } from './photo.ts';
import { shownName } from './user.ts';

// A customer's sign-off on a checklist or a work order (migration 0095): who
// signed, in what capacity, how (a signature drawn with a finger or a mouse, or
// their name typed when drawing is not possible), when, and which account
// captured it. A drawn signature is an image in the photos bucket, checked by
// the same magic-byte inspection a photo is.
//
// While a sign-off stands, the checklist or work order it signs is locked: the
// Worker refuses every edit of it with a message naming the signer, until a
// manager re-opens it. Re-opening never deletes the sign-off; it is stamped
// with who re-opened it, when, and why, and stays in the record beside any
// later one, so the history of what the customer accepted is never rewritten.

export const SIGNOFF_METHODS = ['drawn', 'typed'] as const;
export type SignoffMethod = (typeof SIGNOFF_METHODS)[number];
export const signoffMethodSchema = z.enum(SIGNOFF_METHODS);

export const SIGNOFF_METHOD_LABELS: Readonly<Record<SignoffMethod, string>> = commonRecord({
  drawn: 'label.signoff_method.drawn',
  typed: 'label.signoff_method.typed',
});

/** The multipart field names of a sign-off upload, shared by the app and the Worker. */
export const SIGNOFF_FORM_FIELDS = {
  signerName: 'signerName',
  signerRole: 'signerRole',
  method: 'method',
  file: 'file',
} as const;

export const signerNameSchema = z
  .string()
  .check(
    z.trim(),
    z.minLength(1, 'Write the name of whoever is signing'),
    z.maxLength(SIGNOFF_NAME_MAX_LENGTH),
  );
export const signerRoleSchema = z.string().check(z.trim(), z.maxLength(SIGNOFF_ROLE_MAX_LENGTH));

/** The text parts of a sign-off upload; the drawn image, when there is one, is the file part. */
export const signoffFieldsSchema = z.strictObject({
  signerName: signerNameSchema,
  signerRole: signerRoleSchema,
  method: signoffMethodSchema,
});
export type SignoffFields = z.infer<typeof signoffFieldsSchema>;

export const signoffSchema = z.object({
  id: idSchema,
  /** The checklist it signs, or null for a work order's. */
  checklistId: z.nullable(idSchema),
  /** The work order it signs, or null for a checklist's. */
  workOrderId: z.nullable(idSchema),
  signerName: z.string(),
  signerRole: z.string(),
  method: signoffMethodSchema,
  /** The drawn signature's format; null for a typed one, which has no image. */
  contentType: z.nullable(photoContentTypeSchema),
  width: z.nullable(z.int().check(z.positive())),
  height: z.nullable(z.int().check(z.positive())),
  signedAt: timestampSchema,
  /** The account that captured the signature; null once that account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  /** When a manager re-opened what was signed; null while the sign-off stands. */
  reopenedAt: z.nullable(timestampSchema),
  reopenedBy: z.nullable(idSchema),
  reopenedByUsername: z.string(),
  /**
   * The re-opening account's display name as it is now ('' when none, or the
   * account is gone); name it with `reopenedByName`. Defaulted so a reply kept
   * from before it existed still reads.
   */
  reopenedByDisplayName: z._default(z.string(), ''),
  reopenReason: z.string(),
});
export type Signoff = z.infer<typeof signoffSchema>;

export const signoffEnvelopeSchema = z.object({ signoff: signoffSchema });

/** The body of POST /api/signoffs/:id/reopen: a reason is always written down. */
export const reopenInputSchema = z.strictObject({
  reason: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Say why it is being re-opened'),
      z.maxLength(SIGNOFF_REOPEN_REASON_MAX_LENGTH),
    ),
});
export type ReopenInput = z.infer<typeof reopenInputSchema>;

/** Who re-opened a sign-off, named as the header names an account (display name, else username). */
export function reopenedByName(
  signoff: Pick<Signoff, 'reopenedByUsername' | 'reopenedByDisplayName'>,
): string {
  return shownName({
    username: signoff.reopenedByUsername,
    displayName: signoff.reopenedByDisplayName,
  });
}

/** The sign-off that stands (the newest one not re-opened), or null when nothing is signed. */
export function standingSignoff(signoffs: readonly Signoff[]): Signoff | null {
  return signoffs.find((signoff) => signoff.reopenedAt === null) ?? null;
}

/** "Ana Ruiz, Site manager": the signer as the page and the report name them. */
export function signerText(signoff: Pick<Signoff, 'signerName' | 'signerRole'>): string {
  return signoff.signerRole === ''
    ? signoff.signerName
    : `${signoff.signerName}, ${signoff.signerRole}`;
}

/** "Signed by Ana Ruiz, Site manager · captured by Randy N": the line under a signature. */
export function signoffLine(signoff: Signoff): string {
  return `${SIGNOFF_METHOD_LABELS[signoff.method]}: ${signerText(signoff)} · captured by ${shownName(signoff)}`;
}

/** Where a drawn signature's bytes are served from, behind the session. */
export function signatureImageHref(id: string): string {
  return `/api/signoffs/${id}/image`;
}
