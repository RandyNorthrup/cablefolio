// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { SEARCH_QUERY_MIN_LENGTH } from '../../shared/constants.ts';
import { searchResponseSchema } from '../../shared/schemas/search.ts';
import { apiRequest } from './http.ts';

/** Whether a query is long enough to send. */
export function searchable(query: string): boolean {
  return query.trim().length >= SEARCH_QUERY_MIN_LENGTH;
}

export function useSearchResults(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ['search', trimmed] as const,
    enabled: searchable(trimmed),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/search?q=${encodeURIComponent(trimmed)}`, searchResponseSchema, {
        signal,
      }),
  });
}
