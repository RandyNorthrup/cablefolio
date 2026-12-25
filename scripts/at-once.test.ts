// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { atOnce } from './at-once.ts';

const ITEMS = Array.from({ length: 20 }, (_, index) => index);

describe('atOnce', () => {
  it('does every item once, never more than the limit at a time', async () => {
    const seen: number[] = [];
    let running = 0;
    let most = 0;
    const failed = await atOnce(ITEMS, { limit: 4, tries: 3 }, async (item) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      running -= 1;
      seen.push(item);
      return true;
    });
    expect(failed).toEqual([]);
    expect(seen.toSorted((a, b) => a - b)).toEqual(ITEMS);
    expect(most).toBe(4);
  });

  it('tries a failed item again, and answers the ones that never worked', async () => {
    const tries = new Map<number, number>();
    const failed = await atOnce(ITEMS, { limit: 3, tries: 3 }, async (item) => {
      const count = (tries.get(item) ?? 0) + 1;
      tries.set(item, count);
      // 5 works the second time; 7 never does.
      return await Promise.resolve(item === 5 ? count === 2 : item !== 7);
    });
    expect(failed).toEqual([7]);
    expect(tries.get(5)).toBe(2);
    expect(tries.get(7)).toBe(3);
    expect(tries.size).toBe(ITEMS.length);
  });
});
