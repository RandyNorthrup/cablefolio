// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { limitSource } from './login-attempts.ts';

// What a rate limit counts as one source (the limits themselves run against
// the real Worker in test/auth.test.ts).

describe('limitSource', () => {
  it('counts every address of an IPv6 /64 as one, and the next /64 as another', () => {
    const source = limitSource('2001:db8:1:2::1');
    expect(limitSource('2001:DB8:1:2:ffff:ffff:ffff:ffff')).toBe(source);
    expect(limitSource('2001:0db8:0001:0002:0:0:0:9')).toBe(source);
    expect(limitSource('2001:db8:1:3::1')).not.toBe(source);
  });

  it('keeps an IPv4 address whole, written as IPv6 or not, and text that is no address as it is', () => {
    expect(limitSource('203.0.113.9')).toBe('203.0.113.9');
    expect(limitSource('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(limitSource('::ffff:203.0.113.10')).not.toBe(limitSource('::ffff:203.0.113.9'));
    expect(limitSource('unknown')).toBe('unknown');
  });
});
