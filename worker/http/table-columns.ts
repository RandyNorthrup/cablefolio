// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ColumnSelection,
  COLUMNS_PARAM,
  parseColumns,
  selectColumns,
  UnknownColumnError,
} from '../../shared/table-columns.ts';
import { invalid } from './errors.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

/**
 * The table narrowed to the request's `columns`, or the whole of it when the
 * parameter is absent; a name the header lacks is a 400 that says which.
 */
export function chosenColumns<T>(
  c: Context<AppEnv>,
  header: readonly string[],
  rows: readonly (readonly T[])[],
): ColumnSelection<T> {
  try {
    return selectColumns(header, rows, parseColumns(c.req.query(COLUMNS_PARAM)));
  } catch (error) {
    if (error instanceof UnknownColumnError) {
      throw invalid(error.message);
    }
    throw error;
  }
}
