// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  RESOURCE_PAGE_SIZE,
  RESOURCE_PAGE_SIZE_MAX,
  SHOW_ARCHIVED_VALUE,
} from '../../shared/constants.ts';
import { type CsvCell, csvFile } from '../../shared/csv.ts';
import { TABLE_FORMATS } from '../../shared/report.ts';
import {
  parseScope,
  RESOURCE_PARAM,
  resourceColumns,
  type ResourcePage,
  type ResourceScope,
  resourceTypeSchema,
  type ResourceType,
  type SortDirection,
} from '../../shared/schemas/resources.ts';
import { getProperty } from '../db/properties.ts';
import { queryResource } from '../db/resources.ts';
import { canReach, estateScope } from '../http/client-scope.ts';
import { notFound } from '../http/errors.ts';
import { chosenColumns } from '../http/table-columns.ts';
import { XLSX_CONTENT_TYPE, xlsxWorkbook } from '../office/xlsx.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The estate-wide "Resources" view:
//   GET /api/resources/:type              one filtered, sorted, paged table
//   GET /api/resources/:type/export.csv   the same rows (all matching) as CSV
// The rows come from worker/db/resources.ts; this route only turns the query
// string into options and writes the reply. Every filter, sort, and page
// happens on the Worker so a phone downloads one page, not the estate.

export const resourceRoutes = new Hono<AppEnv>();

/** The record type from the path, or a 404 for anything not on the tab list. */
function typeParam(c: Context<AppEnv>): ResourceType {
  const parsed = z.safeParse(resourceTypeSchema, c.req.param('type'));
  if (!parsed.success) {
    throw notFound('That resource type');
  }
  return parsed.data;
}

const filtersSchema = z.record(z.string(), z.string());

/** The column filters from the `filters` query param (JSON), or none when it is absent or malformed. */
function readFilters(c: Context<AppEnv>): Record<string, string> {
  const raw = c.req.query(RESOURCE_PARAM.filters);
  if (raw === undefined || raw === '') {
    return {};
  }
  try {
    const parsed = z.safeParse(filtersSchema, JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** A non-negative integer from a query param, or the fallback when it is absent or not a number. */
function intParam(value: string | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) || parsed < 0 ? fallback : parsed;
}

interface CommonOptions {
  readonly scope: ReturnType<typeof parseScope>;
  /** Archived clients and properties too; left out by default. */
  readonly archived: boolean;
  readonly filters: Record<string, string>;
  readonly sort: string | null;
  readonly dir: SortDirection;
}

/**
 * The tables are the organization's, and a limited account's are its client's:
 * no scope means the whole organization, or that client, and a scope under a
 * client the account cannot reach — another organization's, or another client
 * for a limited account — is, to it, not there.
 */
async function scopeWithin(
  c: Context<AppEnv>,
  scope: ResourceScope | null,
): Promise<ResourceScope | null> {
  const limited = c.get('user').clientScope;
  if (scope === null) {
    return limited === null ? null : { type: 'client', id: limited };
  }
  const property = scope.type === 'client' ? null : await getProperty(c.env.DB, scope.id);
  const clientId = scope.type === 'client' ? scope.id : (property?.clientId ?? null);
  if (clientId === null || !(await canReach(c, clientId))) {
    throw notFound(scope.type === 'client' ? 'Client' : 'Property');
  }
  return scope;
}

/** The scope, filters, and sort a request carries, shared by the page and the CSV routes. */
async function commonOptions(c: Context<AppEnv>, type: ResourceType): Promise<CommonOptions> {
  const sortParam = c.req.query(RESOURCE_PARAM.sort) ?? null;
  const known = resourceColumns(type).some((column) => column.key === sortParam);
  return {
    scope: await scopeWithin(c, parseScope(c.req.query(RESOURCE_PARAM.scope))),
    archived: c.req.query(RESOURCE_PARAM.archived) === SHOW_ARCHIVED_VALUE,
    filters: readFilters(c),
    sort: known ? sortParam : null,
    dir: c.req.query(RESOURCE_PARAM.dir) === 'desc' ? 'desc' : 'asc',
  };
}

/** The current view (or every matching row) as a table: CSV, or an Excel workbook with the same rows. */
for (const format of TABLE_FORMATS) {
  resourceRoutes.get(`/resources/:type/export.${format}`, async (c) => {
    const type = typeParam(c);
    const common = await commonOptions(c, type);
    const { rows } = await queryResource(c.env.DB, estateScope(c), type, {
      ...common,
      page: 0,
      pageSize: 0,
      all: true,
    });
    const columns = resourceColumns(type);
    // The columns a link picks are named by their headings, as the table shows
    // them.
    const { header, rows: body } = chosenColumns(
      c,
      columns.map((column) => column.label),
      rows.map((row): CsvCell[] => columns.map((column) => row.cells[column.key] ?? '')),
    );
    c.header('Content-Disposition', `attachment; filename="resources-${type}.${format}"`);
    if (format === 'xlsx') {
      c.header('Content-Type', XLSX_CONTENT_TYPE);
      return c.body(xlsxWorkbook([{ name: type, header, rows: body }]).buffer);
    }
    c.header('Content-Type', 'text/csv; charset=utf-8');
    return c.body(csvFile(header, body));
  });
}

resourceRoutes.get('/resources/:type', async (c) => {
  const type = typeParam(c);
  const common = await commonOptions(c, type);
  const page = intParam(c.req.query(RESOURCE_PARAM.page), 0);
  const pageSize = Math.min(
    Math.max(intParam(c.req.query(RESOURCE_PARAM.pageSize), RESOURCE_PAGE_SIZE), 1),
    RESOURCE_PAGE_SIZE_MAX,
  );
  const result = await queryResource(c.env.DB, estateScope(c), type, {
    ...common,
    page,
    pageSize,
    all: false,
  });
  const reply: ResourcePage = { rows: result.rows, total: result.total, page, pageSize };
  return c.json(reply);
});
