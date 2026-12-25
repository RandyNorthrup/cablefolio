// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  NAME_MAX_LENGTH,
  NOTES_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  TICKET_REF_MAX_LENGTH,
  TICKET_URL_MAX_LENGTH,
} from '../constants.ts';
import { APP_LOCALES, tCommon } from '../i18n/index.ts';

// Field shapes shared by every entity. Names are trimmed and bounded; free
// text is bounded; ids are the UUIDs the Worker generates.

export const idSchema = z.string().check(z.uuid());

export const timestampSchema = z.string().check(z.minLength(1));

/** A calendar date as a date input gives it: 'YYYY-MM-DD', a real day of the calendar. */
export const dateSchema = z.iso.date('A date is YYYY-MM-DD');

export const nameSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(NAME_MAX_LENGTH));

/** A name the server fills in when left blank (items: see item-names.ts). */
export const optionalNameSchema = z.string().check(z.trim(), z.maxLength(NAME_MAX_LENGTH));

export const shortTextSchema = z.string().check(z.trim(), z.maxLength(SHORT_TEXT_MAX_LENGTH));

export const notesSchema = z.string().check(z.maxLength(NOTES_MAX_LENGTH));

export const sortOrderSchema = z.int();

/** A supported application locale tag stored on a user profile or organization. */
export const localeSchema = z.enum(APP_LOCALES, {
  error: () => tCommon('validation.locale_invalid'),
});

/** A 3-letter uppercase ISO-4217 currency code stored on an organization (e.g. `USD`, `EUR`). */
export const currencySchema = z
  .string()
  .check(z.trim(), z.regex(/^[A-Z]{3}$/u, { error: () => tCommon('validation.currency_invalid') }));

const HTTP_URL_SCHEMA = z.url({ protocol: /^https?$/u });

/** True only for a well-formed http:// or https:// URL without embedded credentials. */
export function isSafeHttpUrl(value: string): boolean {
  if (!z.safeParse(HTTP_URL_SCHEMA, value).success) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

/** Optional external PSA ticket code on a work order or note. */
export const ticketRefSchema = z.string().check(z.trim(), z.maxLength(TICKET_REF_MAX_LENGTH));

/** Optional external PSA ticket URL; blank or a safe http(s) link without credentials. */
export const ticketUrlSchema = z.string().check(
  z.trim(),
  z.maxLength(TICKET_URL_MAX_LENGTH),
  z.refine((value) => value === '' || isSafeHttpUrl(value), 'Enter an http:// or https:// URL'),
);

/** Label shown for a ticket reference/URL pair, or '' when neither is recorded. */
export function ticketDisplayLabel(ticketRef: string, ticketUrl: string): string {
  if (ticketRef !== '') {
    return ticketRef;
  }
  return ticketUrl === '' ? '' : 'Open ticket';
}

/** The identity of any node a photo or cable run can point at. */
export const NODE_TYPES = ['client', 'property', 'room', 'rack', 'item', 'drop'] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const nodeTypeSchema = z.enum(NODE_TYPES);

export const pathEntrySchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
  /** Absent only in a legacy offline cache or a non-node breadcrumb. */
  identifier: z.optional(z.string()),
  /** A child can hang from a numbered port on this item. */
  port: z.optional(z.int().check(z.positive())),
});
export type PathEntry = z.infer<typeof pathEntrySchema>;
export const pathSchema = z.array(pathEntrySchema);

/**
 * The archive record a photo or a file carries in place of a delete: when it
 * was archived, by whom, and why, with the name and path of the node it hung
 * off captured at that moment so the record still reads once the node is
 * gone. Each schema spreads these after its own fields.
 */
export const archiveFields = {
  /** When it was archived; null while it is current. */
  archivedAt: z.nullable(timestampSchema),
  /** The account that archived it (no longer looked up, so it survives the account). */
  archivedBy: z.nullable(idSchema),
  archivedByUsername: z.string(),
  /**
   * The archiving account's display name as it is now ('' when none, or the
   * account is gone): name the person with `shownName`. Defaulted so a reply
   * kept from before it existed still reads.
   */
  archivedByDisplayName: z._default(z.string(), ''),
  archiveReason: z.string(),
  /** The node's name and path from the client down, as they were when archived; empty while current. */
  nodeName: z.string(),
  path: pathSchema,
};

/**
 * Buy the seat a request needs: sent after a 402 `seat_purchase_required` was
 * shown and confirmed, with the moment its price was previewed at, so the
 * charge is the one the manager saw.
 */
export const addSeatSchema = z.strictObject({ prorationDate: z.int().check(z.positive()) });
export type AddSeat = z.infer<typeof addSeatSchema>;
