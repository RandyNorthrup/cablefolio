// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { ADDRESS_QUERY_MAX_LENGTH, ADDRESS_QUERY_MIN_LENGTH } from '../constants.ts';

// Address autocomplete: the client types into "Address line 1", the Worker
// asks Mapbox, and each suggestion carries the parts the property form fills
// in — line 1, city, region, and postal code — so one tap completes four
// fields. See worker/geocode/mapbox.ts for the mapping from Mapbox features.

export const addressQuerySchema = z
  .string()
  .check(z.trim(), z.minLength(ADDRESS_QUERY_MIN_LENGTH), z.maxLength(ADDRESS_QUERY_MAX_LENGTH));

export const addressSuggestionSchema = z.object({
  /** Stable id for the option (Mapbox's feature id), for React keys. */
  id: z.string(),
  /** The whole address on one line, shown in the suggestion list. */
  label: z.string(),
  /** Street line for "Address line 1". */
  addressLine1: z.string(),
  city: z.string(),
  /** State/region, the short code when Mapbox gives one (e.g. "CA"). */
  region: z.string(),
  postalCode: z.string(),
});
export type AddressSuggestion = z.infer<typeof addressSuggestionSchema>;

export const addressSuggestionsSchema = z.object({
  suggestions: z.array(addressSuggestionSchema),
});
