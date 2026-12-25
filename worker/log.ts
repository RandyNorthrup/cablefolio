// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Structured logging. Every line the Worker writes is one JSON object so
// Cloudflare Workers Logs can index and filter it (`event`, `requestId`,
// `status`, …) and so an incident can be traced from the reference the
// person saw on screen to the request that failed. Nothing here ever
// receives a request body, a cookie, a query string, or a secret: callers
// pass the fields named below and nothing else.

export type LogLevel = 'info' | 'warn' | 'error';

interface BaseEntry {
  readonly level: LogLevel;
  readonly event: string;
  /** The app-generated id echoed as `X-Request-Id`; absent outside a request. */
  readonly requestId?: string;
}

export interface RequestEntry extends BaseEntry {
  readonly event: 'request';
  readonly method: string;
  /** Path only, never the query string (search terms are client data). */
  readonly path: string;
  readonly status: number;
  readonly durationMs: number;
  /** Cloudflare's own id for the edge request, to cross-reference the dashboard. */
  readonly ray: string | null;
  readonly userId: string | null;
}

export interface ErrorEntry extends BaseEntry {
  readonly level: 'error';
  readonly event:
    'unhandled' | 'config' | 'database' | 'pdf' | 'mail' | 'geocode' | 'mcp' | 'scheduled';
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  /** Whose scheduled work failed (worker/index.ts `scheduled`), which has no request to name. */
  readonly organizationId?: string;
  /** Which of its jobs that was, by what the job would have logged. */
  readonly job?: string;
}

export interface NoteEntry extends BaseEntry {
  readonly event:
    | 'pdf'
    | 'mail'
    | 'security'
    | 'geocode'
    | 'webhook'
    | 'idempotency'
    | 'recycle_bin'
    | 'database'
    | 'secret_link'
    | 'billing'
    | 'backup'
    | 'scheduled'
    | 'digest'
    | 'organization_deletion'
    | 'service_notice';
  readonly message: string;
  readonly detail?: string;
}

export type LogEntry = RequestEntry | ErrorEntry | NoteEntry;

const WRITERS: Readonly<Record<LogLevel, (line: string) => void>> = {
  info: (line) => {
    console.info(line);
  },
  warn: (line) => {
    console.warn(line);
  },
  error: (line) => {
    console.error(line);
  },
};

/** Write one JSON line at the entry's level. */
export function logEvent(entry: LogEntry): void {
  WRITERS[entry.level](JSON.stringify(entry));
}

/** The fields of an unknown thrown value that are safe and useful to log. */
export function describeError(error: unknown): Pick<ErrorEntry, 'name' | 'message' | 'stack'> {
  if (error instanceof Error) {
    return error.stack === undefined
      ? { name: error.name, message: error.message }
      : { name: error.name, message: error.message, stack: error.stack };
  }
  return { name: 'Error', message: String(error) };
}
