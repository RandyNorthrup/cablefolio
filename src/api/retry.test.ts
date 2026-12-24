// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import {
  QUERY_RETRY_BASE_DELAY_MS,
  QUERY_RETRY_LIMIT,
  QUERY_RETRY_MAX_DELAY_MS,
} from '../constants.ts';
import { ApiError } from './http.ts';
import { retryDelay, shouldRetry } from './retry.ts';

describe('shouldRetry', () => {
  it('tries a network failure again, up to the limit', () => {
    const dropped = new TypeError('Failed to fetch');
    expect(shouldRetry(0, dropped)).toBe(true);
    expect(shouldRetry(QUERY_RETRY_LIMIT - 1, dropped)).toBe(true);
    expect(shouldRetry(QUERY_RETRY_LIMIT, dropped)).toBe(false);
  });

  it('never retries an answer from the server', () => {
    const answered = new ApiError(HTTP_STATUS.NOT_FOUND, API_ERROR.NOT_FOUND, 'No such client');
    expect(shouldRetry(0, answered)).toBe(false);
  });
});

describe('retryDelay', () => {
  it('doubles from the base delay and stops at the cap', () => {
    expect(retryDelay(0)).toBe(QUERY_RETRY_BASE_DELAY_MS);
    expect(retryDelay(1)).toBe(QUERY_RETRY_BASE_DELAY_MS * 2);
    expect(retryDelay(10)).toBe(QUERY_RETRY_MAX_DELAY_MS);
  });
});
