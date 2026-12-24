// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect } from 'react';
import {
  DEFAULT_CURRENCY,
  normalizeLocale,
  resolveLocale,
  setActiveCurrency,
  setActiveLocale,
  textDirection,
} from '../../shared/i18n/index.ts';
import { useSession } from '../auth/session.ts';

const LOCALE_OVERRIDE_KEY = 'pm_locale_override';
const LOCALE_RESET_VALUE = 'reset';

function readLocaleOverride(): string | null {
  try {
    const query = new URLSearchParams(window.location.search).get('locale');
    if (query === LOCALE_RESET_VALUE) {
      window.sessionStorage.removeItem(LOCALE_OVERRIDE_KEY);
      return null;
    }
    if (query !== null) {
      const valid = normalizeLocale(query, { allowPseudo: true });
      if (valid !== null) {
        window.sessionStorage.setItem(LOCALE_OVERRIDE_KEY, valid);
        return valid;
      }
    }
    return window.sessionStorage.getItem(LOCALE_OVERRIDE_KEY);
  } catch {
    return null;
  }
}

// Apply any explicit ?locale= / session override synchronously before first paint
// so pseudo-locale sweeps render in en-XA on frame 1 without a flash of English.
if (typeof window !== 'undefined') {
  const initial = normalizeLocale(readLocaleOverride(), { allowPseudo: true });
  if (initial !== null) {
    setActiveLocale(initial, true);
    document.documentElement.lang = initial;
    document.documentElement.dir = textDirection(initial);
  }
}

/**
 * Synchronizes the active catalog locale, organization currency, and `<html lang dir>`
 * from URL/session override -> user profile -> organization default -> browser languages.
 */
export function LocaleSync(): null {
  const session = useSession();
  const userLocale = session.data?.authenticated === true ? (session.data.locale ?? null) : null;
  const organizationLocale =
    session.data?.authenticated === true ? (session.data.organizationLocale ?? null) : null;
  const organizationCurrency =
    session.data?.authenticated === true
      ? (session.data.organizationCurrency ?? DEFAULT_CURRENCY)
      : DEFAULT_CURRENCY;

  useEffect(() => {
    const override = readLocaleOverride();
    const browserLanguages =
      typeof navigator === 'undefined'
        ? null
        : (navigator.languages.length > 0 ? navigator.languages : [navigator.language]).join(', ');
    const resolved = resolveLocale({
      override,
      userLocale,
      organizationLocale,
      acceptLanguage: browserLanguages,
      allowPseudo: true,
    });
    const isExplicit = override !== null || userLocale !== null || organizationLocale !== null;
    setActiveLocale(resolved, isExplicit);
    setActiveCurrency(organizationCurrency);
    document.documentElement.lang = resolved;
    document.documentElement.dir = textDirection(resolved);
  }, [userLocale, organizationLocale, organizationCurrency]);

  return null;
}
