// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createTranslator, translatedRecord } from './core.ts';
import { COMMON_EN } from './locales/en/common.ts';
import { getActiveLocale } from './runtime.ts';

export {
  APP_LOCALES,
  COMMON_CURRENCIES,
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  LOCALE_LABELS,
  PSEUDO_LOCALE,
  createTranslator,
  formatIcu,
  intlLocaleOf,
  isRtlLocale,
  normalizeLocale,
  parseAcceptLanguage,
  pseudoLocalize,
  resolveLocale,
  textDirection,
  type AppLocale,
  type MessageValues,
  type SupportedLocale,
} from './core.ts';
export {
  getActiveCurrency,
  getActiveLocale,
  setActiveCurrency,
  setActiveLocale,
  subscribeI18n,
} from './runtime.ts';

const commonTranslator = createTranslator({ en: COMMON_EN }, getActiveLocale);

/** Translate a shared message ID using the active SPA locale or an explicit locale. */
export const tCommon = commonTranslator.t;

/** Build a live locale-aware label record backed by `COMMON_EN`. */
export function commonRecord<M extends Readonly<Record<string, keyof typeof COMMON_EN>>>(
  keyMap: M,
): Readonly<{ readonly [K in keyof M]: string }> {
  return translatedRecord(keyMap, commonTranslator);
}
