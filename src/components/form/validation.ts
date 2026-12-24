// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { ApiError } from '../../api/http.ts';
import { OfflineParentError } from '../../offline/store.ts';

// Turns validation failures (client-side zod, or the API's issue list) into a
// map of field → message that the form primitives display inline.

export type FieldErrors = Readonly<Record<string, string>>;

export function issuesToErrors(
  issues: readonly { readonly path: string; readonly message: string }[],
): FieldErrors {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path === '' ? '_form' : issue.path;
    if (!(key in errors)) {
      errors[key] = issue.message;
    }
  }
  return errors;
}

/** First message for a field or anything nested under it (e.g. `extras.0.key`). */
export function firstErrorUnder(errors: FieldErrors, prefix: string): string | undefined {
  const entry = Object.entries(errors).find(
    ([key]) => key === prefix || key.startsWith(`${prefix}.`),
  );
  return entry?.[1];
}

/** Validate locally; returns the parsed value or the field errors. */
export function validate<T>(
  schema: z.ZodMiniType<T>,
  value: unknown,
): { ok: true; value: T } | { ok: false; errors: FieldErrors } {
  const result = z.safeParse(schema, value);
  if (result.success) {
    return { ok: true, value: result.data };
  }
  return {
    ok: false,
    errors: issuesToErrors(
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    ),
  };
}

/** Field errors from an API failure, plus a form-level message. */
export function errorsFromApi(error: unknown): FieldErrors {
  if (error instanceof OfflineParentError) {
    return { _form: error.message };
  }
  if (error instanceof ApiError) {
    return { _form: error.message, ...issuesToErrors(error.issues) };
  }
  return { _form: 'Could not reach the server. Check your connection and try again.' };
}
