// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  describeGuestPass,
  guestAttribution,
  guestPassHref,
  guestPassInputSchema,
  guestPassState,
} from './guest-pass.ts';

describe('guest-pass schemas and helpers', () => {
  it('validates input bounds and rejects empty names, bad emails, or out-of-range expiry', () => {
    const valid = z.parse(guestPassInputSchema, {
      guestName: '  Apex Low Voltage  ',
      guestEmail: 'lead@apex.example',
      scopeNote: 'IDF 2B pull & photos',
      permissions: 'capture',
      expiresInDays: 7,
    });
    expect(valid.guestName).toBe('Apex Low Voltage');

    expect(
      z.safeParse(guestPassInputSchema, {
        guestName: ' ',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 7,
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(guestPassInputSchema, {
        guestName: 'Sub',
        guestEmail: 'not-an-email',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 7,
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(guestPassInputSchema, {
        guestName: 'Sub',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 31,
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(guestPassInputSchema, {
        guestName: 'Sub',
        guestEmail: '',
        scopeNote: '',
        permissions: 'photos_notes',
        expiresInDays: 0,
      }).success,
    ).toBe(false);
  });

  it('prefers revoked over expired in guestPassState and formats attribution, labels, and URLs', () => {
    const now = Date.parse('2026-12-10T00:00:00.000Z');
    expect(guestPassState({ revokedAt: null, expiresAt: '2026-12-12T00:00:00.000Z' }, now)).toBe(
      'live',
    );
    expect(guestPassState({ revokedAt: null, expiresAt: '2026-12-09T00:00:00.000Z' }, now)).toBe(
      'expired',
    );
    expect(
      guestPassState(
        { revokedAt: '2026-12-08T00:00:00.000Z', expiresAt: '2026-12-09T00:00:00.000Z' },
        now,
      ),
    ).toBe('revoked');

    const pass = { prefix: 'ab12cd34', guestName: 'Jordan Lee' };
    expect(describeGuestPass(pass)).toBe('ab12cd34 · Jordan Lee');
    expect(guestPassHref('sec_123')).toBe('/share/guest/sec_123');
    expect(guestAttribution(pass, 'Patch panel dressed', 200)).toBe(
      '[Guest: Jordan Lee (ab12cd34)] Patch panel dressed',
    );
    expect(guestAttribution(pass, ' ', 200)).toBe('[Guest: Jordan Lee (ab12cd34)]');
    expect(guestAttribution(pass, 'x'.repeat(100), 40)).toHaveLength(40);
  });
});
