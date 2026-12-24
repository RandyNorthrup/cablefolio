// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { DROP_BATCH_MAX } from '../constants.ts';
import { dropBatchInputSchema, hasCounter } from './drop-batch.ts';

const PANEL = '77777777-7777-4777-8777-777777777777';

const base = {
  pattern: 'PP1-{n}',
  count: 4,
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  lengthUnit: 'ft',
};

describe('dropBatchInputSchema', () => {
  it('fills the start, padding, origin, color, and status when left out', () => {
    expect(z.parse(dropBatchInputSchema, base)).toEqual({
      ...base,
      start: 1,
      padding: 0,
      fromNode: null,
      color: null,
      status: 'active',
    });
  });

  it('refuses a pattern with nothing that counts', () => {
    expect(hasCounter('PP1-{n}')).toBe(true);
    expect(hasCounter('PP1-{port}')).toBe(true);
    expect(hasCounter('PP1-01')).toBe(false);
    const result = z.safeParse(dropBatchInputSchema, { ...base, pattern: 'PP1-01' });
    expect(result.success).toBe(false);
    expect(z.safeParse(dropBatchInputSchema, { ...base, pattern: '  ' }).success).toBe(false);
  });

  it('bounds the count, the start, and the padding', () => {
    expect(z.safeParse(dropBatchInputSchema, { ...base, count: 0 }).success).toBe(false);
    expect(z.safeParse(dropBatchInputSchema, { ...base, count: DROP_BATCH_MAX }).success).toBe(
      true,
    );
    expect(z.safeParse(dropBatchInputSchema, { ...base, count: DROP_BATCH_MAX + 1 }).success).toBe(
      false,
    );
    expect(z.safeParse(dropBatchInputSchema, { ...base, start: 0 }).success).toBe(false);
    expect(z.safeParse(dropBatchInputSchema, { ...base, padding: 4 }).success).toBe(false);
    expect(z.safeParse(dropBatchInputSchema, { ...base, padding: 3 }).success).toBe(true);
  });

  it('takes an origin with a port and the run vocabularies', () => {
    const withOrigin = z.parse(dropBatchInputSchema, {
      ...base,
      fromNode: { type: 'item', id: PANEL, port: 3 },
      color: 'green',
      status: 'spare',
    });
    expect(withOrigin.fromNode).toEqual({ type: 'item', id: PANEL, port: 3 });
    expect(withOrigin.status).toBe('spare');
    expect(z.safeParse(dropBatchInputSchema, { ...base, cableType: 'string' }).success).toBe(false);
    expect(z.safeParse(dropBatchInputSchema, { ...base, color: 'teal' }).success).toBe(false);
  });
});
