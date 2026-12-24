// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { ACCESS_CODE_MAX_LENGTH, ACCESS_NOTES_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';

// A property's access codes: the alarm, the gate, the lockbox, and a free
// note on where and how. Stored exactly like device credentials — one
// AES-256-GCM sealed value per property (worker/crypto/aead.ts) — and
// returned only by the reveal endpoint, never in a property, tree, search,
// export, report, or history response. The plain access facts anyone may
// read (parking, how to get in, hours) are columns on the property instead.

const code = z.string().check(z.trim(), z.maxLength(ACCESS_CODE_MAX_LENGTH));

export const propertyAccessSchema = z.object({
  alarmCode: code,
  gateCode: code,
  lockboxCode: code,
  notes: z.string().check(z.maxLength(ACCESS_NOTES_MAX_LENGTH)),
});
export type PropertyAccess = z.infer<typeof propertyAccessSchema>;

export const EMPTY_ACCESS: PropertyAccess = {
  alarmCode: '',
  gateCode: '',
  lockboxCode: '',
  notes: '',
};

/** Field key → label, in form order; the history names changed fields by these, never by value. */
export const ACCESS_LABELS: Readonly<Record<keyof PropertyAccess, string>> = commonRecord({
  alarmCode: 'label.access.alarmcode',
  gateCode: 'label.access.gatecode',
  lockboxCode: 'label.access.lockboxcode',
  notes: 'label.access.notes',
});

/** The fields whose value differs, by label only. */
export function changedAccessLabels(before: PropertyAccess, after: PropertyAccess): string[] {
  return (Object.keys(ACCESS_LABELS) as (keyof PropertyAccess)[])
    .filter((key) => before[key] !== after[key])
    .map((key) => ACCESS_LABELS[key]);
}

/** Whether anything at all is recorded. */
export function hasAnyAccess(access: PropertyAccess): boolean {
  return Object.values(access).some((value) => value !== '');
}

/** The reveal reply. */
export const accessEnvelopeSchema = z.object({ access: propertyAccessSchema });
