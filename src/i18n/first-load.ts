// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useSyncExternalStore } from 'react';
import {
  createTranslator,
  getActiveCurrency,
  getActiveLocale,
  subscribeI18n,
  type SupportedLocale,
} from '../../shared/i18n/index.ts';
import { FIRST_LOAD_EN } from '../../shared/i18n/locales/en/first-load.ts';

/**
 * Translate a message of the first script: what `main.tsx` loads before anyone
 * is signed in, and the parts the signed-in app shares with it. Everything else
 * takes `t` from index.ts, which carries the whole catalog
 * (first-script.test.ts keeps that one out of the first script).
 */
export const { t } = createTranslator({ en: FIRST_LOAD_EN }, getActiveLocale);

/** Subscribe to the active browser locale (`en` or `en-XA`). */
export function useLocale(): SupportedLocale {
  return useSyncExternalStore(subscribeI18n, getActiveLocale, getActiveLocale);
}

/** Subscribe to the active organization's ISO-4217 currency code. */
export function useCurrency(): string {
  return useSyncExternalStore(subscribeI18n, getActiveCurrency, getActiveCurrency);
}
