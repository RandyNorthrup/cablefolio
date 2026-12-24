// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { ADDRESS_QUERY_MIN_LENGTH, ADDRESS_SUGGEST_DEBOUNCE_MS } from '../../shared/constants.ts';
import { addressSuggestionsSchema } from '../../shared/schemas/address.ts';
import { useDebouncedValue } from '../hooks/use-debounced-value.ts';
import { apiRequest } from './http.ts';
import type { AddressSuggestion } from '../../shared/schemas/address.ts';

// Address suggestions for the property form. The query is debounced so typing
// makes at most one request per pause, and a failure (including the 503 when
// no token is configured) is swallowed to an empty list: the field stays a
// plain input rather than showing an error the person cannot act on.

/** Whether a query is long enough to look up. */
export function longEnoughToSuggest(query: string): boolean {
  return query.trim().length >= ADDRESS_QUERY_MIN_LENGTH;
}

export interface AddressSuggestState {
  readonly suggestions: readonly AddressSuggestion[];
  readonly loading: boolean;
}

export function useAddressSuggestions(query: string): AddressSuggestState {
  const debounced = useDebouncedValue(query, ADDRESS_SUGGEST_DEBOUNCE_MS).trim();
  const enabled = longEnoughToSuggest(debounced);
  const result = useQuery({
    queryKey: ['address-suggest', debounced] as const,
    enabled,
    // A failed lookup should not retry in the background behind every keystroke.
    retry: false,
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/geocode/address?q=${encodeURIComponent(debounced)}`,
        addressSuggestionsSchema,
        { signal },
      ),
  });
  return {
    suggestions: result.data?.suggestions ?? [],
    loading: enabled && result.isFetching,
  };
}
