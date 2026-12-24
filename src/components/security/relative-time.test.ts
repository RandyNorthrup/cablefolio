// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { describeRelativeTime } from './relative-time.ts';

const NOW = Date.parse('2026-09-04T12:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function ago(elapsed: number): string {
  return new Date(NOW - elapsed).toISOString();
}

describe('describeRelativeTime', () => {
  it('reads recent moments as a distance and older ones as a date', () => {
    expect(describeRelativeTime(ago(0), NOW)).toBe('just now');
    expect(describeRelativeTime(ago(MINUTE - 1), NOW)).toBe('just now');
    expect(describeRelativeTime(ago(5 * MINUTE), NOW)).toBe('5 minutes ago');
    expect(describeRelativeTime(ago(HOUR), NOW)).toBe('1 hour ago');
    expect(describeRelativeTime(ago(3 * HOUR), NOW)).toBe('3 hours ago');
    expect(describeRelativeTime(ago(DAY), NOW)).toBe('yesterday');
    expect(describeRelativeTime(ago(7 * DAY), NOW)).toBe('7 days ago');
    const old = describeRelativeTime(ago(8 * DAY), NOW);
    expect(old).not.toMatch(/ago/u);
    expect(old).toMatch(/2026/u);
  });
});
