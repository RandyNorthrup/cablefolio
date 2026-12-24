// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { STOCK_PLACE_NOTES_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { itemTypeSchema } from '../item-types.ts';
import { idSchema, nameSchema, sortOrderSchema, timestampSchema } from './common.ts';

// Stock places: where a device physically is before it is installed — the
// account's warehouse, a van, an office shelf. A place belongs to the account
// and to no client, so a spare switch riding in the van is not yet anybody's.
//
// A place is not a container of the tree. The device keeps the container it
// already has (a property's inventory already means "not placed at this
// property yet") and names the place it is sitting in; the journey
// warehouse → van → site → room is place A, then place B, then the place
// cleared as a room or a rack is set.

/** What kind of place it is. The list drives the form's choice and the chip on each row. */
export const STOCK_PLACE_KINDS = ['warehouse', 'van', 'office', 'other'] as const;
export type StockPlaceKind = (typeof STOCK_PLACE_KINDS)[number];
export const stockPlaceKindSchema = z.enum(STOCK_PLACE_KINDS);

export const STOCK_PLACE_KIND_LABELS: Readonly<Record<StockPlaceKind, string>> = commonRecord({
  warehouse: 'label.stock_place_kind.warehouse',
  van: 'label.stock_place_kind.van',
  office: 'label.stock_place_kind.office',
  other: 'label.stock_place_kind.other',
});

/** The kind a new place opens on: most of them are the one store room. */
export const DEFAULT_STOCK_PLACE_KIND: StockPlaceKind = 'warehouse';

const notesSchema = z.string().check(z.maxLength(STOCK_PLACE_NOTES_MAX_LENGTH));

export const stockPlaceSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: stockPlaceKindSchema,
  notes: z.string(),
  sortOrder: sortOrderSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type StockPlace = z.infer<typeof stockPlaceSchema>;

const stockPlaceFields = {
  name: nameSchema,
  kind: stockPlaceKindSchema,
  notes: notesSchema,
};

export const stockPlaceInputSchema = z.object({
  ...stockPlaceFields,
  kind: z._default(stockPlaceFields.kind, DEFAULT_STOCK_PLACE_KIND),
  notes: z._default(stockPlaceFields.notes, ''),
});
export type StockPlaceInput = z.infer<typeof stockPlaceInputSchema>;

export const stockPlacePatchSchema = z.partial(z.object(stockPlaceFields));
export type StockPlacePatch = z.infer<typeof stockPlacePatchSchema>;

/** Field key → the label its form shows; the history names edits by these. */
export const STOCK_PLACE_FIELD_LABELS: Readonly<Record<keyof StockPlaceInput, string>> =
  commonRecord({
    name: 'label.stock_place_field.name',
    kind: 'label.stock_place_field.kind',
    notes: 'label.stock_place_field.notes',
  });

/**
 * A device sitting in a stock place, as the Stock page lists it: the device
 * itself, and the client and property it belongs to, since a device in the
 * warehouse is still recorded against the site it is destined for.
 */
export const stockItemSchema = z.object({
  id: idSchema,
  name: z.string(),
  identifier: z.string(),
  type: itemTypeSchema,
  stockPlaceId: idSchema,
  clientId: idSchema,
  clientName: z.string(),
  propertyId: idSchema,
  propertyName: z.string(),
});
export type StockItem = z.infer<typeof stockItemSchema>;

export const stockPlaceEnvelopeSchema = z.object({ place: stockPlaceSchema });
export const stockListSchema = z.object({
  /** Every place of the account, in order. */
  places: z.array(stockPlaceSchema),
  /** Every device in one of them; for a limited account, its own client's alone. */
  items: z.array(stockItemSchema),
});
export type StockList = z.infer<typeof stockListSchema>;

/** Body of POST /api/items/:id/stock: the place it is now in, or null for none. */
export const stockMoveSchema = z.object({ stockPlaceId: z.nullable(idSchema) });
export type StockMove = z.infer<typeof stockMoveSchema>;

/** What an empty end of a movement reads as, in the log and on the item page. */
export const NO_STOCK_PLACE = 'nowhere';

/**
 * "From Warehouse to Van 2": the movement as the change history records it.
 * Either end may be empty — a device coming into stock for the first time,
 * or one taken out of it — and reads as "nowhere" rather than as a blank.
 */
export function stockMoveSummary(from: string, to: string): string {
  return `From ${from === '' ? NO_STOCK_PLACE : from} to ${to === '' ? NO_STOCK_PLACE : to}`;
}

/** "Warehouse · Bay 3": the place on one line, leaving out what is blank. */
export function describeStockPlace(place: Pick<StockPlace, 'kind' | 'notes'>): string {
  return [STOCK_PLACE_KIND_LABELS[place.kind], place.notes]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The name of the place `id` names; '' when it names none. The column is
 * ON DELETE SET NULL, so an id that matches no place in `places` means the
 * list has not arrived yet, never a place that has gone — the fact stays
 * blank until it has rather than inventing a name for it.
 */
export function stockPlaceName(places: readonly StockPlace[], id: string | null): string {
  if (id === null) {
    return '';
  }
  return places.find((place) => place.id === id)?.name ?? '';
}
