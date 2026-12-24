// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { portUsage, UNUSED_PORT_KEYS, usageMetric } from './unused-ports.ts';

describe('portUsage', () => {
  it('splits a device with a mix of linked, landed, and empty ports', () => {
    // Ports 1-2 linked, 3 has a run landed, 4-6 empty, on a 6-port device.
    const usage = portUsage(6, new Set([1, 2]), new Set([3]));
    expect(usage).toEqual({ free: 4, landedNotLinked: 1, neverUsed: 3 });
  });

  it('counts a port that is both linked and landed as linked, not idle', () => {
    // Port 1 has a run landed AND a link through it: it is in use, not free.
    const usage = portUsage(2, new Set([1]), new Set([1, 2]));
    expect(usage).toEqual({ free: 1, landedNotLinked: 1, neverUsed: 0 });
  });

  it('ignores ports past the declared capacity', () => {
    // A stray link on port 9 of a 4-port device does not invent capacity.
    const usage = portUsage(4, new Set([9]), new Set());
    expect(usage).toEqual({ free: 4, landedNotLinked: 0, neverUsed: 4 });
  });

  it('reads free as the sum of the two idle states', () => {
    const usage = portUsage(8, new Set([1, 2, 3]), new Set([4, 5]));
    expect(usage.free).toBe(usage.landedNotLinked + usage.neverUsed);
    expect(usage.free).toBe(5);
  });
});

describe('usageMetric', () => {
  const usage = portUsage(10, new Set([1, 2]), new Set([3, 4, 5]));
  it('reads each key off a usage', () => {
    expect(usageMetric(usage, 'portsFree')).toBe(usage.free);
    expect(usageMetric(usage, 'portsLandedNotLinked')).toBe(usage.landedNotLinked);
    expect(usageMetric(usage, 'portsNeverUsed')).toBe(usage.neverUsed);
  });
  it('names the three metrics C7 reports', () => {
    expect([...UNUSED_PORT_KEYS]).toEqual(['portsFree', 'portsLandedNotLinked', 'portsNeverUsed']);
  });
});
