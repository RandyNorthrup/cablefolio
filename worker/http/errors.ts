// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { API_ERROR, type ApiErrorCode, HTTP_STATUS } from '../../shared/constants.ts';
import { ConfigError } from '../env.ts';
import { translateWorkerError, tWorker } from '../i18n.ts';
import { describeError, logEvent } from '../log.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** An error the API deliberately reports to the client. */
export class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ApiErrorCode,
    message: string,
    readonly headers: Readonly<Record<string, string>> = {},
    /**
     * Fields the client needs beside the code and the message. A 412
     * `stale` carries `current`, the row as it now stands, so an offline
     * queue can show what changed under it without a second request.
     */
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}

export function notFound(what: string): AppError {
  return new AppError(HTTP_STATUS.NOT_FOUND, API_ERROR.NOT_FOUND, `${what} not found`);
}

/** A request that parsed but breaks a rule the schema alone cannot express. */
export function invalid(message: string): AppError {
  return new AppError(HTTP_STATUS.BAD_REQUEST, API_ERROR.VALIDATION, message);
}

/** Signed in, but the role does not allow this. */
export function forbidden(message: string): AppError {
  return new AppError(HTTP_STATUS.FORBIDDEN, API_ERROR.FORBIDDEN, message);
}

/** A create that collides with something that already exists. */
export function conflict(message: string): AppError {
  return new AppError(HTTP_STATUS.CONFLICT, API_ERROR.CONFLICT, message);
}

/** A write under an archived client or property; the message names the way back. */
export function archived(message: string): AppError {
  return new AppError(HTTP_STATUS.CONFLICT, API_ERROR.ARCHIVED, message);
}

/** A body or part over the documented size ceiling. */
export function tooLarge(message: string): AppError {
  return new AppError(HTTP_STATUS.PAYLOAD_TOO_LARGE, API_ERROR.PAYLOAD_TOO_LARGE, message);
}

/** Bytes that are not one of the accepted image formats. */
export function unsupportedMedia(message: string): AppError {
  return new AppError(
    HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
    API_ERROR.UNSUPPORTED_MEDIA_TYPE,
    message,
  );
}

export interface ErrorBody {
  readonly error: ApiErrorCode;
  readonly message: string;
  /** The request's id, so the person can quote it and the log line be found. */
  readonly requestId: string;
  readonly issues?: readonly { path: string; message: string }[];
}

/** The diagnostic the short-ID uniqueness trigger raises (migration 0051): no submitted value is in it. */
const IDENTIFIER_TAKEN_TRIGGER = 'PM_IDENTIFIER_TAKEN';

/**
 * Whether a failed write hit the short-ID uniqueness trigger: the row's ID is
 * already used in the parent it was going to. A route that moves many rows at
 * once asks this to leave the clashing one where it is rather than fail the
 * whole batch (the plan's room re-check).
 */
export function isIdentifierTaken(error: unknown): boolean {
  return error instanceof Error && error.message.includes(IDENTIFIER_TAKEN_TRIGGER);
}

/**
 * SQLite's diagnostic for a write one of the database's own constraints
 * refused: the kind, then what it guards — an index by name (an expression
 * index, such as a link end's port and side) or the table's columns. It
 * names the constraint and never a submitted value.
 */
const CONSTRAINT_FAILURE =
  /(?<kind>UNIQUE|PRIMARY KEY|FOREIGN KEY|CHECK|NOT NULL) constraint failed(?::\s*(?:index '(?<index>\w+)'|(?<columns>[\w.]+(?:,\s*[\w.]+)*)))?/u;

/** What a link end's port clash means for the person (migration 0105: one link per port, position, and side). */
const LINK_PORT_TAKEN =
  'That port is already taken on that side by another link. Reload to see it, then choose another port.';

/** The person's words for the unique places the rules guard first, by what SQLite names. */
const TAKEN_MESSAGES: Readonly<Record<string, string>> = {
  idx_connections_a_port: LINK_PORT_TAKEN,
  idx_connections_b_port: LINK_PORT_TAKEN,
  'connections.drop_id': 'That run already carries a link. Reload to see it.',
};

/**
 * The answer for a write the database refused after the Worker's rules let
 * it through — two saves racing for one port, or a case a rule does not see —
 * or null when `error` is not a constraint failure. A clash with what is
 * already recorded (a unique place taken, a row it refers to removed
 * meanwhile) is a 409 that says what to do; a value the database will not
 * store is a 400. Never a 500: the request was refused, not broken.
 */
function constraintRefusal(error: Error): AppError | null {
  const groups = CONSTRAINT_FAILURE.exec(error.message)?.groups;
  const kind = groups?.['kind'];
  if (groups === undefined || kind === undefined) {
    return null;
  }
  if (kind === 'CHECK' || kind === 'NOT NULL') {
    return invalid('A value is outside what can be stored here. Check the form and try again.');
  }
  if (kind === 'FOREIGN KEY') {
    return conflict('Something this refers to was removed meanwhile. Reload and try again.');
  }
  const target = groups['index'] ?? groups['columns'] ?? '';
  return conflict(
    TAKEN_MESSAGES[target] ??
      'That would duplicate something already recorded. Reload to see it, then try again.',
  );
}

/**
 * Hono `onError` handler. Known errors become their JSON shape; validation
 * errors list their issues; a database constraint the rules did not catch is
 * a 409 or a 400 (`constraintRefusal`); anything else is a 500 with the error and its
 * stack logged under the request id (never the request body, cookies, or
 * secrets) and a generic body that carries only that id.
 */
export function handleError(error: Error, c: Context<AppEnv>): Response {
  const requestId = c.get('requestId');
  const locale = c.get('locale');
  // These fixed trigger diagnostics contain no submitted values. Preserve the
  // same explicit validation/conflict response for create, edit, move and import.
  if (isIdentifierTaken(error)) {
    return handleError(conflict(tWorker('trigger.identifier_taken', undefined, locale)), c);
  }
  if (error.message.includes('PM_IDENTIFIER_FORMAT')) {
    return handleError(invalid(tWorker('trigger.identifier_format', undefined, locale)), c);
  }
  if (error instanceof AppError) {
    const body: ErrorBody & Record<string, unknown> = {
      ...error.details,
      error: error.code,
      message: translateWorkerError(error.message, locale),
      requestId,
    };
    for (const [name, value] of Object.entries(error.headers)) {
      c.header(name, value);
    }
    return c.json(body, error.status);
  }
  if (error instanceof z.core.$ZodError) {
    const body: ErrorBody = {
      error: API_ERROR.VALIDATION,
      message: tWorker('system.validation_failed', undefined, locale),
      requestId,
      issues: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    };
    return c.json(body, HTTP_STATUS.BAD_REQUEST);
  }
  const refusal = constraintRefusal(error);
  if (refusal !== null) {
    // A rule gap or a race worth knowing about: the constraint's own words,
    // which carry no submitted value, go to the log beside the request id.
    logEvent({
      level: 'warn',
      event: 'database',
      requestId,
      message: 'A write reached a database constraint the rules did not catch',
      detail: error.message,
    });
    return handleError(refusal, c);
  }
  if (error instanceof ConfigError) {
    logEvent({ level: 'error', event: 'config', requestId, ...describeError(error) });
    const body: ErrorBody = {
      error: API_ERROR.MISCONFIGURED,
      message: tWorker('system.misconfigured', undefined, locale),
      requestId,
    };
    return c.json(body, HTTP_STATUS.INTERNAL_SERVER_ERROR);
  }
  logEvent({ level: 'error', event: 'unhandled', requestId, ...describeError(error) });
  const body: ErrorBody = {
    error: API_ERROR.INTERNAL,
    message: tWorker('system.unexpected', undefined, locale),
    requestId,
  };
  return c.json(body, HTTP_STATUS.INTERNAL_SERVER_ERROR);
}
