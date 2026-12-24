// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useInfiniteQuery } from '@tanstack/react-query';
import {
  appendLogFilters,
  EMPTY_LOG_FILTERS,
  type LogFilters,
  logFilterQuery,
} from '../../shared/log-filters.ts';
import { auditListSchema } from '../../shared/schemas/audit.ts';
import { apiRequest } from './http.ts';

// The security audit log, newest first, a page at a time: the first page is the
// newest entries, and each further page is the entries before the oldest one
// shown (GET /api/audit?before=<at>). A paged query rather than one query per
// page so that, when a write refetches everything, the pages come back in order
// and an entry never appears twice. Optional filters narrow it by date range,
// action, and user, combined with `before`.

function auditPath(before: string | null, filters: LogFilters): string {
  const params = new URLSearchParams();
  if (before !== null) {
    params.set('before', before);
  }
  // The audit log has no resource type, so nodeType never travels.
  appendLogFilters(params, filters, false);
  const query = params.toString();
  return query === '' ? '/api/audit' : `/api/audit?${query}`;
}

/** The audit log with these filters as CSV: every matching entry, not a page. */
export function auditCsvPath(filters: LogFilters): string {
  const query = logFilterQuery(filters, false);
  return query === '' ? '/api/audit/export.csv' : `/api/audit/export.csv?${query}`;
}

/** `enabled` false leaves the log unfetched (a user never sees it). */
export function useAuditLog(enabled: boolean, filters: LogFilters = EMPTY_LOG_FILTERS) {
  return useInfiniteQuery({
    queryKey: ['audit', logFilterQuery(filters, false)] as const,
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) =>
      await apiRequest(auditPath(pageParam, filters), auditListSchema, { signal }),
    getNextPageParam: (last) => {
      const oldest = last.events.at(-1);
      return last.truncated && oldest !== undefined ? oldest.at : null;
    },
  });
}
