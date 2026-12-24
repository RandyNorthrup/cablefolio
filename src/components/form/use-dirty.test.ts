// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDirty } from './use-dirty.ts';

describe('useDirty', () => {
  it('is false for the opening values, true once they differ, and false again when they match', () => {
    const { result, rerender } = renderHook(({ values }) => useDirty(values), {
      initialProps: { values: { name: 'Acme', tags: ['a'], poe: false } },
    });
    expect(result.current).toBe(false);
    rerender({ values: { name: 'Acme', tags: ['a'], poe: false } });
    expect(result.current).toBe(false);
    rerender({ values: { name: 'Acme', tags: ['a', 'b'], poe: false } });
    expect(result.current).toBe(true);
    rerender({ values: { name: 'Acme', tags: ['a'], poe: true } });
    expect(result.current).toBe(true);
    rerender({ values: { name: 'Acme', tags: ['a'], poe: false } });
    expect(result.current).toBe(false);
  });
});
