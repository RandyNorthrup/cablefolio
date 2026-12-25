// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { SERVICE_NOTICE_BODY_MAX_LENGTH, SERVICE_NOTICE_SUBJECT_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// A service notice (migration 0142): mail from the people who run the
// installation to the owners and admins of every organization on it, about the
// service itself. The words are plain text and are never edited once sent.

export const SERVICE_NOTICE_KINDS = [
  'terms',
  'prices',
  'subprocessors',
  'maintenance',
  'security',
  'other',
] as const;
export type ServiceNoticeKind = (typeof SERVICE_NOTICE_KINDS)[number];
const serviceNoticeKindSchema = z.enum(SERVICE_NOTICE_KINDS);
export const SERVICE_NOTICE_KIND_LABELS: Readonly<Record<ServiceNoticeKind, string>> = commonRecord(
  {
    terms: 'label.service_notice_kind.terms',
    prices: 'label.service_notice_kind.prices',
    subprocessors: 'label.service_notice_kind.subprocessors',
    maintenance: 'label.service_notice_kind.maintenance',
    security: 'label.service_notice_kind.security',
    other: 'label.service_notice_kind.other',
  },
);

/** What the operator writes, and what POST /api/platform/notices/test mails to them alone. */
export const serviceNoticeDraftSchema = z.strictObject({
  kind: serviceNoticeKindSchema,
  subject: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Required'),
      z.maxLength(SERVICE_NOTICE_SUBJECT_MAX_LENGTH),
      z.regex(/^\P{Cc}*$/u, 'One line of plain text'),
    ),
  body: z.string().check(
    z.overwrite((text) => text.replaceAll('\r\n', '\n')),
    z.trim(),
    z.minLength(1, 'Required'),
    z.maxLength(SERVICE_NOTICE_BODY_MAX_LENGTH),
  ),
});
export type ServiceNoticeDraft = z.infer<typeof serviceNoticeDraftSchema>;

/**
 * POST /api/platform/notices. The id is the client's, chosen when the form
 * opens, so a request sent again finds the notice it already made instead of
 * mailing everybody twice.
 */
export const serviceNoticeInputSchema = z.strictObject({
  ...serviceNoticeDraftSchema.shape,
  id: idSchema,
});
export type ServiceNoticeInput = z.infer<typeof serviceNoticeInputSchema>;

/** Who a notice would reach if it were sent now. */
export const serviceNoticeAudienceSchema = z.object({
  organizations: z.int(),
  people: z.int(),
  /** Organizations with no owner or admin who has confirmed an address: a notice does not reach them. */
  unreached: z.int(),
});
export type ServiceNoticeAudience = z.infer<typeof serviceNoticeAudienceSchema>;

export const serviceNoticeSchema = z.object({
  id: idSchema,
  kind: serviceNoticeKindSchema,
  subject: z.string(),
  createdByUsername: z.string(),
  /** The sender's display name as it is now; '' when none, or once the account is gone. */
  createdByDisplayName: z.string(),
  createdAt: timestampSchema,
  /** How many organizations and people it was addressed to. */
  organizations: z.int(),
  recipients: z.int(),
  sent: z.int(),
  waiting: z.int(),
  failed: z.int(),
  /** People who had left, or no longer managed an organization, before their turn came. */
  skipped: z.int(),
});
export type ServiceNotice = z.infer<typeof serviceNoticeSchema>;
export const serviceNoticeListSchema = z.object({ notices: z.array(serviceNoticeSchema) });

/** GET /api/platform/notices/:id: the notice with its words. */
const serviceNoticeDetailSchema = z.object({ ...serviceNoticeSchema.shape, body: z.string() });
export type ServiceNoticeDetail = z.infer<typeof serviceNoticeDetailSchema>;
export const serviceNoticeEnvelopeSchema = z.object({ notice: serviceNoticeDetailSchema });
