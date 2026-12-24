// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { intlLocaleOf } from './i18n/core.ts';
import { getActiveLocale } from './i18n/runtime.ts';

const RULES = new Map<string, Intl.PluralRules>();

function pluralRules(locale?: string): Intl.PluralRules {
  const tag = intlLocaleOf(locale ?? getActiveLocale());
  const cached = RULES.get(tag);
  if (cached !== undefined) {
    return cached;
  }
  const created = new Intl.PluralRules(tag);
  RULES.set(tag, created);
  return created;
}

/** Select the singular or plural noun form via `Intl.PluralRules` for `locale`. */
export function pluralWord(count: number, one: string, many: string, locale?: string): string {
  return pluralRules(locale).select(count) === 'one' ? one : many;
}

/** "1 device", "3 devices": a count with its locale-aware singular or plural noun. */
export function plural(count: number, one: string, many: string, locale?: string): string {
  return `${String(count)} ${pluralWord(count, one, many, locale)}`;
}
