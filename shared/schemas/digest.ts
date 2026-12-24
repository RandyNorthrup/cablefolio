// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { timestampSchema } from './common.ts';
import type { AttentionGap } from './attention.ts';

// The expiry digest (migration 0122): a weekly or monthly email, to each person
// who asks for it, of what is due from the dates recorded in the app. It is
// built from the same lists as the attention page, so the mail and the page
// always agree, scoped to what the person may see. It reads stored dates and
// polls nothing: it is not monitoring.

export const DIGEST_FREQUENCIES = ['off', 'weekly', 'monthly'] as const;
export type DigestFrequency = (typeof DIGEST_FREQUENCIES)[number];
export const digestFrequencySchema = z.enum(DIGEST_FREQUENCIES);
export const DIGEST_FREQUENCY_LABELS: Readonly<Record<DigestFrequency, string>> = commonRecord({
  off: 'label.digest_frequency.off',
  weekly: 'label.digest_frequency.weekly',
  monthly: 'label.digest_frequency.monthly',
});

/** One section of the digest: the attention list it reads, and its heading in the mail. */
export interface DigestSection {
  readonly gap: AttentionGap;
  readonly title: string;
}

/**
 * What the digest lists, in the order it lists it. Each is a recorded date (or,
 * for a run, the absence of a recorded test) the attention page already judges.
 */
export const DIGEST_SECTIONS: readonly DigestSection[] = [
  { gap: 'warrantyEndingSoon', title: 'Warranties ending soon or ended' },
  { gap: 'pastSupportEnd', title: 'Devices past end of support' },
  { gap: 'recordsExpired', title: 'Records and circuit contracts expired' },
  { gap: 'recordsExpiringSoon', title: 'Records and circuit contracts expiring soon' },
  { gap: 'articlesReviewOverdue', title: 'Articles past their review date' },
  { gap: 'dropsNeverTested', title: 'Runs never tested' },
  { gap: 'checklistsOverdue', title: 'Checklists past their due date' },
];

export const digestSettingsSchema = z.object({
  frequency: digestFrequencySchema,
  /** Mail is set up on this deployment (MAIL_FROM and the EMAIL binding); without it nothing is sent. */
  mail: z.boolean(),
  /** The address the digest goes to: the account's own; '' when it has none. */
  email: z.string(),
  /** When a digest last went out, and how many things it listed; null before the first. */
  lastSentAt: z.nullable(timestampSchema),
  lastCount: z.int(),
});
export type DigestSettings = z.infer<typeof digestSettingsSchema>;

export const digestInputSchema = z.strictObject({ frequency: digestFrequencySchema });
export type DigestInput = z.infer<typeof digestInputSchema>;
