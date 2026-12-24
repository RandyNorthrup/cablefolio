// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  appendLogFilters,
  EMPTY_LOG_FILTERS,
  hasLogFilters,
  logFilterQuery,
} from './log-filters.ts';

describe('hasLogFilters', () => {
  it('is false for the empty set and for whitespace-only fields', () => {
    expect(hasLogFilters(EMPTY_LOG_FILTERS)).toBe(false);
    expect(hasLogFilters({ ...EMPTY_LOG_FILTERS, user: ' '.repeat(3) })).toBe(false);
  });

  it('is true once any field is set', () => {
    expect(hasLogFilters({ ...EMPTY_LOG_FILTERS, action: 'created' })).toBe(true);
  });
});

describe('appendLogFilters', () => {
  it('adds the set fields and carries the resource type only when asked', () => {
    const withType = new URLSearchParams();
    appendLogFilters(
      withType,
      { from: '2026-09-01', to: '2026-09-07', action: 'updated', nodeType: 'item', user: 'randy' },
      true,
    );
    expect(withType.get('from')).toBe('2026-09-01');
    expect(withType.get('to')).toBe('2026-09-07');
    expect(withType.get('action')).toBe('updated');
    expect(withType.get('nodeType')).toBe('item');
    expect(withType.get('user')).toBe('randy');

    const noType = new URLSearchParams();
    appendLogFilters(
      noType,
      { ...EMPTY_LOG_FILTERS, nodeType: 'item', action: 'login_failed' },
      false,
    );
    expect(noType.get('nodeType')).toBeNull();
    expect(noType.get('action')).toBe('login_failed');
  });

  it('adds nothing for the empty set', () => {
    expect(logFilterQuery(EMPTY_LOG_FILTERS, true)).toBe('');
  });
});
