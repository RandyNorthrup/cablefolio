// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS } from '../../../shared/constants.ts';
import { ApiError } from '../../api/http.ts';
import { OfflineParentError } from '../../offline/store.ts';
import { errorsFromApi, firstErrorUnder, issuesToErrors, validate } from './validation.ts';

describe('validation helpers', () => {
  it('keeps the first message per field and routes empty paths to the form', () => {
    expect(
      issuesToErrors([
        { path: 'name', message: 'Required' },
        { path: 'name', message: 'Too long' },
        { path: '', message: 'Broken' },
      ]),
    ).toEqual({ name: 'Required', _form: 'Broken' });
  });

  it('validates locally with dotted paths for nested fields', () => {
    const schema = z.object({ details: z.object({ va: z.number() }) });
    const bad = validate(schema, { details: { va: 'x' } });
    expect(bad).toEqual({ ok: false, errors: { 'details.va': expect.any(String) } });
    expect(validate(schema, { details: { va: 1 } })).toEqual({
      ok: true,
      value: { details: { va: 1 } },
    });
  });

  it('finds the first message under a nested prefix', () => {
    const errors = { 'extras.1.key': 'Required', name: 'Too long' };
    expect(firstErrorUnder(errors, 'extras')).toBe('Required');
    expect(firstErrorUnder(errors, 'name')).toBe('Too long');
    expect(firstErrorUnder(errors, 'details')).toBeUndefined();
  });

  it('turns API errors into form and field messages', () => {
    const error = new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      API_ERROR.VALIDATION,
      'Request failed validation',
      [{ path: 'label', message: 'Required' }],
    );
    expect(errorsFromApi(error)).toEqual({ _form: 'Request failed validation', label: 'Required' });
    expect(errorsFromApi(new OfflineParentError('Keep the parent first'))).toEqual({
      _form: 'Keep the parent first',
    });
    expect(errorsFromApi(new Error('boom'))['_form']).toContain('Could not reach the server');
  });
});
