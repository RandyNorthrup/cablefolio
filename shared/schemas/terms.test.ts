// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { termsAcceptanceSchema, termsStateOf } from './terms.ts';

describe('where an organization stands with the terms', () => {
  const VERSION = '2026-12-25';

  it.each([
    ['needed', null],
    ['changed', '2026-06-01'],
    ['accepted', VERSION],
    // The setting went back to an earlier version: the later one was agreed to.
    ['accepted', '2027-06-01'],
  ])('is %s for %s', (state, accepted) => {
    expect(termsStateOf(accepted, VERSION)).toBe(state);
  });
});

describe('the request that accepts them', () => {
  it('names the version, a day, and nothing else', () => {
    expect(termsAcceptanceSchema.parse({ version: '2026-12-25' })).toEqual({
      version: '2026-12-25',
    });
    for (const wrong of [{}, { version: '' }, { version: 'latest' }, { version: null }]) {
      expect(termsAcceptanceSchema.safeParse(wrong).success).toBe(false);
    }
    expect(
      termsAcceptanceSchema.safeParse({ version: '2026-12-25', userId: 'someone' }).success,
    ).toBe(false);
  });
});
