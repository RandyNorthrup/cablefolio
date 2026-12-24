// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { EMPTY_LOG_FILTERS, type LogFilters, logFilterQuery } from '../../shared/log-filters.ts';
import { historySchema } from '../../shared/schemas/history.ts';
import { nodeSegment } from '../navigation.ts';
import { apiRequest } from './http.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// The change history of one node (everything at or under it) or, with no scope,
// of the whole map. Writes invalidate every query (see hooks.ts), so a fresh
// entry appears as soon as the change that made it lands. Optional filters
// narrow the list by date range, action, resource type, and user; the default
// (no filters) is the request the log always answered.

export interface HistoryScope {
  readonly type: NodeType;
  readonly id: string;
}

/** `enabled` false leaves the list unfetched until someone opens it. */
export function useHistory(scope: HistoryScope | null, filters: LogFilters = EMPTY_LOG_FILTERS) {
  const query = logFilterQuery(filters, true);
  const base =
    scope === null ? '/api/history' : `/api/${nodeSegment(scope.type)}/${scope.id}/history`;
  const path = query === '' ? base : `${base}?${query}`;
  return useQuery({
    queryKey: ['history', scope?.type ?? 'all', scope?.id ?? '', query] as const,
    queryFn: async ({ signal }) => await apiRequest(path, historySchema, { signal }),
  });
}
