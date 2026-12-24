// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, pathSchema, timestampSchema } from './common.ts';

// The credential exposure report, for offboarding: every stored secret one
// account revealed that has not changed since its latest reveal — a device's
// credentials, a property's access codes, a client vault entry — with where it
// lives and when it was revealed, so the people who stay know what to rotate.
// It names secrets, never their values (IT Glue calls the same list "at-risk
// passwords").
//
// "Changed since" is read from what the app records about each kind:
//   - device credentials and access codes: a `credentials_set` /
//     `access_set` or a removal in the change history after the reveal (the
//     history writes those only when a field actually changed);
//   - a vault entry: the entry saved after the reveal (its `updated_at`), the
//     vault keeping no finer record. A save that changed only its label
//     therefore counts as a change, which can leave out an entry whose
//     password stayed the same; the report says so.
// A secret removed from the map since is not listed: there is nothing left
// in the app to rotate.

export const EXPOSURE_KINDS = ['credentials', 'access', 'vault'] as const;
export type ExposureKind = (typeof EXPOSURE_KINDS)[number];
export const exposureKindSchema = z.enum(EXPOSURE_KINDS);

export const EXPOSURE_KIND_LABELS: Readonly<Record<ExposureKind, string>> = commonRecord({
  credentials: 'label.exposure_kind.credentials',
  access: 'label.exposure_kind.access',
  vault: 'label.exposure_kind.vault',
});

export const exposureEntrySchema = z.object({
  kind: exposureKindSchema,
  /** The device, the property, or the vault entry the secret belongs to. */
  recordId: idSchema,
  /** The device's or property's name, or the vault entry's "Label (Category)". */
  name: z.string(),
  /** Where it lives, from the client down: the device, the property, or (a vault entry) its client. */
  path: pathSchema,
  /** The account's latest reveal of it. */
  revealedAt: timestampSchema,
  /** How many times the account revealed it. */
  reveals: z.int().check(z.positive()),
  /**
   * A vault reveal recorded before reveals named their entry by id (migration
   * 0101), traced by the entry's name and category instead; an entry renamed
   * since cannot be traced, and counts as changed.
   */
  tracedByName: z.boolean(),
});
export type ExposureEntry = z.infer<typeof exposureEntrySchema>;

export const exposureReportSchema = z.object({
  account: z.object({
    id: idSchema,
    username: z.string(),
    /** The account's display name ('' when none): the page names it with `shownName`. */
    displayName: z._default(z.string(), ''),
  }),
  /** Newest reveal first. */
  entries: z.array(exposureEntrySchema),
});
export type ExposureReport = z.infer<typeof exposureReportSchema>;
