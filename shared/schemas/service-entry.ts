// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SERVICE_NOTES_MAX_LENGTH,
  SERVICE_SUMMARY_MAX_LENGTH,
  SERVICE_TECHNICIAN_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { midSentence } from '../mid-sentence.ts';
import { dateSchema, idSchema, timestampSchema } from './common.ts';

// A device's service history: the visits, inspections, repairs, and
// deficiencies recorded against one device. An entry names the day the work was
// done — not the day it was typed, since a visit is often written up afterwards
// — who did it, what was found, and whether it is still open. A deficiency that
// is open is the one the property's "Needs attention" list grows a row for;
// everything else is history.

/** What the entry is. The list drives the form's choice and the chip beside each row. */
export const SERVICE_KINDS = ['service', 'inspection', 'deficiency', 'repair'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const serviceKindSchema = z.enum(SERVICE_KINDS);

export const SERVICE_KIND_LABELS: Readonly<Record<ServiceKind, string>> = commonRecord({
  service: 'label.service_kind.service',
  inspection: 'label.service_kind.inspection',
  deficiency: 'label.service_kind.deficiency',
  repair: 'label.service_kind.repair',
});

/** Whether the entry is still outstanding. A visit is closed; a deficiency starts open. */
export const SERVICE_STATUSES = ['open', 'closed'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];
export const serviceStatusSchema = z.enum(SERVICE_STATUSES);

export const SERVICE_STATUS_LABELS: Readonly<Record<ServiceStatus, string>> = commonRecord({
  open: 'label.service_status.open',
  closed: 'label.service_status.closed',
});

/** The kind that means something is wrong: the only one the attention list counts. */
export const DEFICIENCY_KIND: ServiceKind = 'deficiency';

const summarySchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'A summary is needed'), z.maxLength(SERVICE_SUMMARY_MAX_LENGTH));
const notesSchema = z.string().check(z.maxLength(SERVICE_NOTES_MAX_LENGTH));
const technicianSchema = z.string().check(z.trim(), z.maxLength(SERVICE_TECHNICIAN_MAX_LENGTH));

export const serviceEntrySchema = z.object({
  id: idSchema,
  itemId: idSchema,
  kind: serviceKindSchema,
  status: serviceStatusSchema,
  /** The day the work was done or the fault was found; null when nobody said. */
  occurredOn: z.nullable(dateSchema),
  summary: z.string(),
  notes: z.string(),
  /** Who did the work, as written; '' when nobody is named. */
  technician: z.string(),
  /** The account that wrote it; null once that account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type ServiceEntry = z.infer<typeof serviceEntrySchema>;

const serviceFields = {
  kind: serviceKindSchema,
  status: serviceStatusSchema,
  occurredOn: z.nullable(dateSchema),
  summary: summarySchema,
  notes: notesSchema,
  technician: technicianSchema,
};

export const serviceEntryInputSchema = z.object({
  ...serviceFields,
  // A deficiency is open until somebody closes it; anything else is a record
  // of work already done, so the form's own default carries either way.
  status: z._default(serviceFields.status, 'open'),
  occurredOn: z._default(serviceFields.occurredOn, null),
  notes: z._default(serviceFields.notes, ''),
  technician: z._default(serviceFields.technician, ''),
});
export type ServiceEntryInput = z.infer<typeof serviceEntryInputSchema>;

export const serviceEntryPatchSchema = z.partial(z.object(serviceFields));
export type ServiceEntryPatch = z.infer<typeof serviceEntryPatchSchema>;

export const serviceEntryEnvelopeSchema = z.object({ entry: serviceEntrySchema });
export const serviceEntryListSchema = z.object({
  /** The most recent first, by the day the work was done. */
  entries: z.array(serviceEntrySchema),
});

/** Field key → the label its form shows; the history names edits by these. */
export const SERVICE_FIELD_LABELS: Readonly<Record<keyof ServiceEntryInput, string>> = commonRecord(
  {
    kind: 'label.service_field.kind',
    status: 'label.service_field.status',
    occurredOn: 'label.service_field.occurredon',
    summary: 'label.service_field.summary',
    notes: 'label.service_field.notes',
    technician: 'label.service_field.technician',
  },
);

/** Whether an entry is a deficiency nobody has closed yet. */
export function isOpenDeficiency(entry: Pick<ServiceEntry, 'kind' | 'status'>): boolean {
  return entry.kind === DEFICIENCY_KIND && entry.status === 'open';
}

/**
 * "Deficiency · open · 2026-09-01 · Sam": one entry on a line, leaving out
 * what is blank. The device page and the report read it the same way, except
 * that the page shows an open deficiency as a mark of its own and leaves its
 * standing out of the line.
 */
export function describeServiceEntry(entry: ServiceEntry, { standing = true } = {}): string {
  return [
    SERVICE_KIND_LABELS[entry.kind],
    standing && entry.status === 'open' ? midSentence(SERVICE_STATUS_LABELS.open) : '',
    entry.occurredOn ?? '',
    entry.technician,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
