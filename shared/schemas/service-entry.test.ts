// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  describeServiceEntry,
  isOpenDeficiency,
  SERVICE_KINDS,
  type ServiceEntry,
  serviceEntryInputSchema,
} from './service-entry.ts';

const AT = '2026-09-02T00:00:00.000Z';

function entry(overrides: Partial<ServiceEntry> = {}): ServiceEntry {
  return {
    id: 's',
    itemId: 'i',
    kind: 'service',
    status: 'closed',
    occurredOn: null,
    summary: 'Annual visit',
    notes: '',
    technician: '',
    userId: null,
    username: '',
    displayName: '',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

describe('serviceEntryInputSchema', () => {
  it('needs a summary and defaults the rest, so one line is a whole entry', () => {
    const parsed = z.safeParse(serviceEntryInputSchema, { kind: 'service', summary: 'Visit' });
    expect(parsed.success).toBe(true);
    expect(parsed.success ? parsed.data : null).toMatchObject({
      status: 'open',
      occurredOn: null,
      notes: '',
      technician: '',
    });
    // A summary of spaces is no summary; a kind outside the four is refused.
    expect(
      z.safeParse(serviceEntryInputSchema, { kind: 'service', summary: ' '.repeat(3) }).success,
    ).toBe(false);
    expect(
      z.safeParse(serviceEntryInputSchema, { kind: 'cleaning', summary: 'Dusted' }).success,
    ).toBe(false);
    // A half-written date is not a date.
    expect(
      z.safeParse(serviceEntryInputSchema, { kind: 'service', summary: 'V', occurredOn: '2026-09' })
        .success,
    ).toBe(false);
  });
});

describe('isOpenDeficiency', () => {
  it('is only the deficiency nobody has closed', () => {
    expect(isOpenDeficiency(entry({ kind: 'deficiency', status: 'open' }))).toBe(true);
    expect(isOpenDeficiency(entry({ kind: 'deficiency', status: 'closed' }))).toBe(false);
    // Every other kind, open or not, is history rather than something wrong.
    for (const kind of SERVICE_KINDS.filter((name) => name !== 'deficiency')) {
      expect(isOpenDeficiency(entry({ kind, status: 'open' }))).toBe(false);
    }
  });
});

describe('describeServiceEntry', () => {
  it('reads the kind, the open state, the day, and who, leaving out what is blank', () => {
    expect(
      describeServiceEntry(
        entry({ kind: 'deficiency', status: 'open', occurredOn: '2026-09-01', technician: 'Sam' }),
      ),
    ).toBe('Deficiency · open · 2026-09-01 · Sam');
    // Where the page marks an open one by itself, the line leaves it out.
    expect(
      describeServiceEntry(entry({ kind: 'deficiency', status: 'open', technician: 'Sam' }), {
        standing: false,
      }),
    ).toBe('Deficiency · Sam');
    // A closed entry does not say so: only what is still outstanding is called out.
    expect(describeServiceEntry(entry({ occurredOn: '2026-01-15' }))).toBe(
      'Service visit · 2026-01-15',
    );
    expect(describeServiceEntry(entry())).toBe('Service visit');
  });
});
