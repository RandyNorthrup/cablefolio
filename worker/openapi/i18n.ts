// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createTranslator, DEFAULT_LOCALE, type SupportedLocale } from '../../shared/i18n/core.ts';
import { OPENAPI_EN } from '../../shared/i18n/locales/en/openapi.ts';

const translator = createTranslator({ en: OPENAPI_EN }, () => DEFAULT_LOCALE);

/** Translate an OpenAPI summary or description into `locale` (defaults to English). */
export function tOpenApi(id: keyof typeof OPENAPI_EN, locale?: SupportedLocale): string {
  return translator.t(id, undefined, locale);
}
