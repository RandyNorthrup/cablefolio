// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  createTranslator,
  DEFAULT_LOCALE,
  formatIcu,
  type MessageValues,
  type SupportedLocale,
} from '../shared/i18n/core.ts';
import { WORKER_EN, type WorkerMessageId } from '../shared/i18n/locales/en/worker.ts';

const translator = createTranslator({ en: WORKER_EN }, () => DEFAULT_LOCALE);

const ERROR_TEMPLATE_BY_EN = new Map<string, string>();
const ENTITY_TEMPLATE_BY_EN = new Map<string, string>();
for (const [key, template] of Object.entries(WORKER_EN)) {
  if (key === 'err.not_found') {
    continue;
  }
  if (key.startsWith('entity.')) {
    ENTITY_TEMPLATE_BY_EN.set(formatIcu(template, DEFAULT_LOCALE), template);
  } else if (key.startsWith('err.') || key.startsWith('trigger.') || key.startsWith('system.')) {
    ERROR_TEMPLATE_BY_EN.set(formatIcu(template, DEFAULT_LOCALE), template);
  }
}

const NOT_FOUND_SUFFIX = ' not found';

/** Translate a Worker catalog message ID into the request locale. */
export function tWorker(
  id: WorkerMessageId,
  values?: MessageValues,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  return translator.t(id, values, locale);
}

/** Translate a Worker error message into `locale` (returns verbatim for `en` or uncataloged dynamic detail). */
export function translateWorkerError(message: string, locale: SupportedLocale): string {
  if (locale === DEFAULT_LOCALE) {
    return message;
  }
  const exact = ERROR_TEMPLATE_BY_EN.get(message);
  if (exact !== undefined) {
    return formatIcu(exact, locale);
  }
  if (message.endsWith(NOT_FOUND_SUFFIX)) {
    const rawEntity = message.slice(0, -NOT_FOUND_SUFFIX.length);
    const entityTemplate = ENTITY_TEMPLATE_BY_EN.get(rawEntity);
    const what = entityTemplate === undefined ? rawEntity : formatIcu(entityTemplate, locale);
    return translator.t('err.not_found', { what }, locale);
  }
  return message;
}
