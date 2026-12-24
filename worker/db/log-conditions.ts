// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { LogFilters } from '../../shared/log-filters.ts';

// The WHERE fragments the change history and the audit log build the same way
// from a filter set (worker/db/history.ts, worker/db/audit.ts): a date range
// on `at`, an exact action, and a username substring. They live here so the
// two logs share one implementation rather than each writing it out. Each log
// adds its own extra conditions (the history a node scope and a resource type;
// the audit log a `before` cursor) around these.

/** The end of a filter's last day as an ISO instant, so `at <= ` includes that whole day. */
const DAY_END_SUFFIX = 'T23:59:59.999Z';

/** Append the date-range and action conditions a blank field adds nothing. */
export function appendDateAndAction(
  conditions: string[],
  binds: unknown[],
  filters: LogFilters,
): void {
  if (filters.from.trim() !== '') {
    conditions.push('at >= ?');
    binds.push(filters.from.trim());
  }
  if (filters.to.trim() !== '') {
    conditions.push('at <= ?');
    binds.push(`${filters.to.trim()}${DAY_END_SUFFIX}`);
  }
  if (filters.action.trim() !== '') {
    conditions.push('action = ?');
    binds.push(filters.action.trim());
  }
}

/** Append a case-insensitive username-substring condition on the given column. */
export function appendUser(
  conditions: string[],
  binds: unknown[],
  column: 'username' | 'actor_username',
  user: string,
): void {
  if (user.trim() !== '') {
    conditions.push(`instr(lower(${column}), ?) > 0`);
    binds.push(user.trim().toLowerCase());
  }
}
