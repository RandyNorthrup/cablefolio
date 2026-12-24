// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { intlLocaleOf } from './i18n/core.ts';
import { getActiveCurrency, getActiveLocale } from './i18n/runtime.ts';

// Locale-aware figures, currency amounts, lists, and relative times: thousands
// grouped ("3,161 ft", not "3161 ft"), at most one decimal ("56.1 W"),
// currencies formatted in the currency's own minor-unit scale via
// Intl.NumberFormat.

const DECIMAL_BASE = 10;
const CENTS_PER_UNIT = 100;
const CACHE_MAX = 64;

/** What stands in a figure's place until the figure arrives. */
export const PENDING_FIGURE = '…';

const FIGURE_FORMATS = new Map<string, Intl.NumberFormat>();
const MONEY_FORMATS = new Map<string, Intl.NumberFormat>();
const LIST_FORMATS = new Map<string, Intl.ListFormat>();
const RELATIVE_FORMATS = new Map<string, Intl.RelativeTimeFormat>();

function resolveIntlTag(locale?: string): string {
  return intlLocaleOf(locale ?? getActiveLocale());
}

function figureFormat(locale?: string): Intl.NumberFormat {
  const tag = resolveIntlTag(locale);
  const cached = FIGURE_FORMATS.get(tag);
  if (cached !== undefined) {
    return cached;
  }
  const created = new Intl.NumberFormat(tag, { maximumFractionDigits: 1 });
  if (FIGURE_FORMATS.size >= CACHE_MAX) {
    FIGURE_FORMATS.clear();
  }
  FIGURE_FORMATS.set(tag, created);
  return created;
}

function moneyFormat(currency: string, locale?: string): Intl.NumberFormat {
  const code = currency.trim().toUpperCase();
  const tag = resolveIntlTag(locale);
  const key = `${tag}:${code}`;
  const cached = MONEY_FORMATS.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const created = new Intl.NumberFormat(tag, { style: 'currency', currency: code });
  if (MONEY_FORMATS.size >= CACHE_MAX) {
    MONEY_FORMATS.clear();
  }
  MONEY_FORMATS.set(key, created);
  return created;
}

/** A measurement or count formatted for `locale` with grouped thousands and at most one decimal. */
export function formatFigure(value: number, locale?: string): string {
  return figureFormat(locale).format(value);
}

/**
 * An amount in the currency's smallest unit (e.g. Stripe amounts: 1250 `'usd'`
 * is `"$12.50"`, 1250 `'jpy'` is `"¥1,250"`). Minor-unit decimal count comes
 * from `Intl`, so zero-decimal currencies are never divided by 100.
 */
export function formatMoney(minorUnits: number, currency: string, locale?: string): string {
  const format = moneyFormat(currency, locale);
  const fraction = format.formatToParts(0).find((part) => part.type === 'fraction');
  const decimals = fraction?.value.length ?? 0;
  return format.format(minorUnits / DECIMAL_BASE ** decimals);
}

/**
 * A recorded item cost (stored as integer cents, i.e. hundredths of the major
 * unit) formatted in the active or explicit organization currency. Returns `''`
 * when `cents` is `null`.
 */
export function formatCost(cents: number | null, currency?: string, locale?: string): string {
  if (cents === null) {
    return '';
  }
  return moneyFormat(currency ?? getActiveCurrency(), locale).format(cents / CENTS_PER_UNIT);
}

/** Format a list of phrases according to the reader's locale (`"a, b, and c"` in English). */
export function formatList(
  items: readonly string[],
  type: Intl.ListFormatType = 'conjunction',
  locale?: string,
): string {
  const tag = resolveIntlTag(locale);
  const key = `${tag}:${type}`;
  let format = LIST_FORMATS.get(key);
  if (format === undefined) {
    format = new Intl.ListFormat(tag, { style: 'long', type });
    if (LIST_FORMATS.size >= CACHE_MAX) {
      LIST_FORMATS.clear();
    }
    LIST_FORMATS.set(key, format);
  }
  return format.format(items);
}

/** Format a relative time offset (`-5, 'minute'` -> `"5 minutes ago"`) in the reader's locale. */
export function formatRelativeUnit(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  locale?: string,
): string {
  const tag = resolveIntlTag(locale);
  let format = RELATIVE_FORMATS.get(tag);
  if (format === undefined) {
    format = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' });
    if (RELATIVE_FORMATS.size >= CACHE_MAX) {
      RELATIVE_FORMATS.clear();
    }
    RELATIVE_FORMATS.set(tag, format);
  }
  return format.format(value, unit);
}
