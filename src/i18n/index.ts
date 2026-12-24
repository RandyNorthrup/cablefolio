// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback } from 'react';
import { createTranslator, getActiveLocale, type MessageValues } from '../../shared/i18n/index.ts';
import { APP_EN, type AppMessageId } from '../../shared/i18n/locales/en/app.ts';
import { useLocale } from './first-load.ts';

export { useCurrency, useLocale } from './first-load.ts';

const translator = createTranslator({ en: APP_EN }, getActiveLocale);

/** Translate an SPA catalog message ID in the active browser locale. */
export const t = translator.t;

/** Bound translator hook that re-renders the component whenever the active locale changes. */
export function useT(): (id: AppMessageId, values?: MessageValues) => string {
  const locale = useLocale();
  return useCallback(
    (id: AppMessageId, values?: MessageValues) => translator.t(id, values, locale),
    [locale],
  );
}
