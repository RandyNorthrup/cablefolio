// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Filters shared by the change history and the security audit log
// (worker/routes/history.ts, worker/routes/audit.ts read them; the History
// and AuditLog components send them). Both logs take the same shape — a date
// range, an action, a resource type, and a user — so the parameter names and
// the query builder live once, here, and each side applies the fields it has.
// Every field blank is the unfiltered request the logs answered before, so
// default behavior is unchanged.

export const LOG_FILTER_PARAM = {
  from: 'from',
  to: 'to',
  action: 'action',
  nodeType: 'nodeType',
  user: 'user',
} as const;

/** A log filter set; '' for a field that is not set. */
export interface LogFilters {
  /** Inclusive start day, 'YYYY-MM-DD'. */
  readonly from: string;
  /** Inclusive end day, 'YYYY-MM-DD'. */
  readonly to: string;
  /** An exact action (a change action, or an audit action). */
  readonly action: string;
  /** A node type (the change log only; the audit log ignores it). */
  readonly nodeType: string;
  /** A case-insensitive substring of the actor's username. */
  readonly user: string;
}

export const EMPTY_LOG_FILTERS: LogFilters = {
  from: '',
  to: '',
  action: '',
  nodeType: '',
  user: '',
};

/** Whether any field is set, so a view knows to show its "clear" control. */
export function hasLogFilters(filters: LogFilters): boolean {
  return (
    filters.from.trim() !== '' ||
    filters.to.trim() !== '' ||
    filters.action.trim() !== '' ||
    filters.nodeType.trim() !== '' ||
    filters.user.trim() !== ''
  );
}

/** Add the set fields to a query string; `nodeType` only travels when the log uses it. */
export function appendLogFilters(
  params: URLSearchParams,
  filters: LogFilters,
  includeNodeType: boolean,
): void {
  if (filters.from.trim() !== '') {
    params.set(LOG_FILTER_PARAM.from, filters.from.trim());
  }
  if (filters.to.trim() !== '') {
    params.set(LOG_FILTER_PARAM.to, filters.to.trim());
  }
  if (filters.action.trim() !== '') {
    params.set(LOG_FILTER_PARAM.action, filters.action.trim());
  }
  if (includeNodeType && filters.nodeType.trim() !== '') {
    params.set(LOG_FILTER_PARAM.nodeType, filters.nodeType.trim());
  }
  if (filters.user.trim() !== '') {
    params.set(LOG_FILTER_PARAM.user, filters.user.trim());
  }
}

/** The query string (without the leading "?") for a log filter set. */
export function logFilterQuery(filters: LogFilters, includeNodeType: boolean): string {
  const params = new URLSearchParams();
  appendLogFilters(params, filters, includeNodeType);
  return params.toString();
}
