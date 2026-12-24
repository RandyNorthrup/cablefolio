// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { SHARE_LABEL_MAX_LENGTH, SHARE_LINK_MAX_DAYS } from '../constants.ts';
import {
  shareExpiryFrom,
  type ShareLink,
  shareLinkInputSchema,
  shareLinkSchema,
  shareLinkState,
} from './share-link.ts';

const AT = '2026-09-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const HOUR_MS = 60 * 60 * 1000;
const ID = '11111111-1111-4111-8111-111111111111';

function link(overrides: Partial<ShareLink> = {}): ShareLink {
  return {
    id: ID,
    propertyId: '22222222-2222-4222-8222-222222222222',
    prefix: 'abcd1234',
    label: 'For the landlord',
    createdBy: '33333333-3333-4333-8333-333333333333',
    createdByUsername: 'randy',
    createdByDisplayName: '',
    createdAt: AT,
    expiresAt: new Date(NOW + HOUR_MS).toISOString(),
    revokedAt: null,
    lastViewedAt: null,
    viewCount: 0,
    ...overrides,
  };
}

describe('shareLinkInputSchema', () => {
  it('accepts a label and a lifetime inside the bounds', () => {
    expect(
      z.parse(shareLinkInputSchema, { label: ' For the landlord ', expiresInDays: 7 }),
    ).toEqual({ label: 'For the landlord', expiresInDays: 7 });
    expect(
      z.parse(shareLinkInputSchema, { label: '', expiresInDays: SHARE_LINK_MAX_DAYS }),
    ).toEqual({ label: '', expiresInDays: SHARE_LINK_MAX_DAYS });
  });

  it('refuses a lifetime outside 1–30 days, a fractional one, and an over-long label', () => {
    for (const expiresInDays of [0, -1, SHARE_LINK_MAX_DAYS + 1, 365, 1.5]) {
      expect(z.safeParse(shareLinkInputSchema, { label: '', expiresInDays }).success).toBe(false);
    }
    expect(
      z.safeParse(shareLinkInputSchema, {
        label: 'a'.repeat(SHARE_LABEL_MAX_LENGTH + 1),
        expiresInDays: 1,
      }).success,
    ).toBe(false);
    // A label of exactly the ceiling is fine; only past it is refused.
    expect(
      z.safeParse(shareLinkInputSchema, {
        label: 'a'.repeat(SHARE_LABEL_MAX_LENGTH),
        expiresInDays: 1,
      }).success,
    ).toBe(true);
  });
});

describe('shareLinkSchema', () => {
  it('parses a row and refuses one whose secret leaked into it', () => {
    expect(z.safeParse(shareLinkSchema, link()).success).toBe(true);
    // Not a shape check for its own sake: the id must be a real id, so a
    // reply that carried a token where the id goes never parses.
    expect(z.safeParse(shareLinkSchema, link({ id: 'not-an-id' })).success).toBe(false);
    expect(z.safeParse(shareLinkSchema, { ...link(), viewCount: 'many' }).success).toBe(false);
  });
});

describe('shareLinkState', () => {
  it('calls a link live only while it is neither revoked nor past its date', () => {
    expect(shareLinkState(link(), NOW)).toBe('live');
    expect(shareLinkState(link({ expiresAt: new Date(NOW - HOUR_MS).toISOString() }), NOW)).toBe(
      'expired',
    );
    expect(shareLinkState(link({ revokedAt: AT }), NOW)).toBe('revoked');
  });

  it('reads a revoked link as revoked even once it has also expired', () => {
    const both = link({ revokedAt: AT, expiresAt: new Date(NOW - HOUR_MS).toISOString() });
    expect(shareLinkState(both, NOW)).toBe('revoked');
  });

  it('treats the expiry moment itself as over', () => {
    const exact = link({ expiresAt: AT });
    expect(shareLinkState(exact, NOW)).toBe('expired');
    expect(shareLinkState(exact, NOW - 1)).toBe('live');
  });
});

describe('shareExpiryFrom', () => {
  it('adds whole days to the creation moment', () => {
    expect(shareExpiryFrom(AT, 1)).toBe('2026-09-07T00:00:00.000Z');
    expect(shareExpiryFrom(AT, SHARE_LINK_MAX_DAYS)).toBe('2026-10-06T00:00:00.000Z');
    expect(shareExpiryFrom(AT, 1)).not.toBe(AT);
  });
});
