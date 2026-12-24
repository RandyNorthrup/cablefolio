// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_CURRENCY, DEFAULT_LOCALE, type SupportedLocale } from './core.ts';

// Client/default active locale and currency store.
//
// In the SPA (one person per tab), `LocaleSync` updates these from the URL
// override, user profile, organization default, and browser language list, and
// React components subscribe via `useSyncExternalStore`.
//
// In the Cloudflare Worker (concurrent requests per isolate), NEVER call the
// setters below — pass `c.get('locale')` and `c.get('currency')` explicitly.

let activeLocale: SupportedLocale = DEFAULT_LOCALE;
let explicitLocale = false;
let activeCurrency = DEFAULT_CURRENCY;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Current active catalog locale (`en` or `en-XA`). */
export function getActiveLocale(): SupportedLocale {
  return activeLocale;
}

/**
 * Locale tag for browser `Intl.DateTimeFormat` when no explicit parameter is
 * passed: `undefined` while using the default `'en'` (so US/UK/CA/AU readers
 * keep their own date order), or the resolved tag once a non-default locale is
 * active.
 */
export function getActiveIntlLocale(): string | undefined {
  if (!explicitLocale) {
    return undefined;
  }
  return activeLocale === DEFAULT_LOCALE ? undefined : activeLocale;
}

/** Update the active SPA locale and notify React subscribers. */
export function setActiveLocale(locale: SupportedLocale, explicit = true): void {
  if (activeLocale === locale && explicitLocale === explicit) {
    return;
  }
  activeLocale = locale;
  explicitLocale = explicit;
  notify();
}

/** Current active organization ISO-4217 currency code (e.g. `USD`). */
export function getActiveCurrency(): string {
  return activeCurrency;
}

/** Update the active SPA currency code and notify React subscribers. */
export function setActiveCurrency(currency: string): void {
  const normalized = currency.trim().toUpperCase();
  if (normalized === '' || activeCurrency === normalized) {
    return;
  }
  activeCurrency = normalized;
  notify();
}

/** Subscribe to active locale or currency changes (`useSyncExternalStore`). */
export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
