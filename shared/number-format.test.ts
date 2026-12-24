// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  formatCost,
  formatFigure,
  formatList,
  formatMoney,
  formatRelativeUnit,
} from './number-format.ts';

describe('formatMoney', () => {
  it('writes Stripe’s smallest units in the currency’s own decimals', () => {
    expect(formatMoney(1250, 'usd')).toBe('$12.50');
    expect(formatMoney(0, 'eur')).toBe('€0.00');
    // A currency without minor units is never divided by a hundred.
    expect(formatMoney(1250, 'jpy')).toBe('¥1,250');
  });
});

describe('formatCost', () => {
  it('formats stored item cents using the active or explicit organization currency', () => {
    expect(formatCost(null)).toBe('');
    expect(formatCost(129_900)).toBe('$1,299.00');
    expect(formatCost(129_900, 'EUR', 'en')).toBe('€1,299.00');
    expect(formatCost(50_000, 'GBP', 'en')).toBe('£500.00');
  });
});

describe('formatList and formatRelativeUnit', () => {
  it('formats conjunction lists and relative units in the requested locale', () => {
    expect(formatList(['router', 'switch', 'AP'], 'conjunction', 'en')).toBe(
      'router, switch, and AP',
    );
    expect(formatRelativeUnit(-5, 'minute', 'en')).toBe('5 minutes ago');
    expect(formatRelativeUnit(-1, 'day', 'en')).toBe('yesterday');
  });
});

describe('formatFigure', () => {
  it('groups thousands and keeps at most one decimal', () => {
    expect(formatFigure(3161)).toBe('3,161');
    expect(formatFigure(2163.9)).toBe('2,163.9');
    expect(formatFigure(56.099999999999994)).toBe('56.1');
    expect(formatFigure(42)).toBe('42');
    expect(formatFigure(0)).toBe('0');
  });
});
