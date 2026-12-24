// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  buildResourceQuery,
  type ResourcePage,
  resourcePageSchema,
  type ResourceQuery,
  type ResourceType,
} from '../../shared/schemas/resources.ts';
import { columnsQuery } from '../../shared/table-columns.ts';
import { apiRequest } from './http.ts';
import type { TableFormat } from '../../shared/report.ts';

// The estate-wide Resources tables. One paged, filtered, sorted read per
// tab (GET /api/resources/:type), keyed by the whole query so paging and
// filtering each get their own cache entry; the previous page stays on
// screen while the next loads, so the table does not blink between them.

/**
 * The API path for a resource page, or its export in `format` (CSV or an Excel
 * workbook) with only `columns` (by heading, in that order) when some are
 * chosen.
 */
export function resourcePath(
  type: ResourceType,
  query: ResourceQuery,
  format: TableFormat | null = null,
  columns: readonly string[] | null = null,
): string {
  const suffix = format === null ? '' : `/export.${format}`;
  const qs = [buildResourceQuery(query), format === null ? '' : columnsQuery(columns)]
    .filter((part) => part !== '')
    .join('&');
  return `/api/resources/${type}${suffix}${qs === '' ? '' : `?${qs}`}`;
}

/** The download URL for the current view's rows, or all matching rows when `query.all` is set. */
export function resourceExportHref(
  type: ResourceType,
  query: ResourceQuery,
  format: TableFormat,
  columns: readonly string[] | null = null,
): string {
  return resourcePath(type, query, format, columns);
}

export function resourceCsvHref(
  type: ResourceType,
  query: ResourceQuery,
  columns: readonly string[] | null = null,
): string {
  return resourceExportHref(type, query, 'csv', columns);
}

export function useResource(type: ResourceType, query: ResourceQuery) {
  return useQuery<ResourcePage>({
    queryKey: ['resources', type, buildResourceQuery(query)] as const,
    queryFn: async ({ signal }) =>
      await apiRequest(resourcePath(type, query), resourcePageSchema, { signal }),
    placeholderData: keepPreviousData,
  });
}
