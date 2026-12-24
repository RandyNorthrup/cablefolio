// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { formatDay } from '../../shared/date-format.ts';
import { lastVerifiedFact } from './last-verified.ts';

// "Last verified 3 Mar 2026 by Nora" in a node's header: the day and the
// person, the day alone when no name was kept, and nothing — an empty fact the
// header leaves out — for a node never seen on a walk.

describe('lastVerifiedFact', () => {
  it('says the day and who, or the day alone, and nothing when never verified', () => {
    const day = formatDay('2026-03-03T10:00:00.000Z');
    expect(
      lastVerifiedFact({ verifiedAt: '2026-03-03T10:00:00.000Z', verifiedBy: 'Nora' }),
    ).toEqual({ label: 'Last verified', value: `${day} by Nora` });
    expect(lastVerifiedFact({ verifiedAt: '2026-03-03T10:00:00.000Z', verifiedBy: '' }).value).toBe(
      day,
    );
    expect(lastVerifiedFact({ verifiedAt: null, verifiedBy: '' }).value).toBe('');
    // A cache kept before migration 0097 has neither field.
    expect(lastVerifiedFact({}).value).toBe('');
  });
});
