// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import {
  APP_LOCALES,
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  PSEUDO_LOCALE,
  createTranslator,
  formatIcu,
  getActiveCurrency,
  getActiveLocale,
  intlLocaleOf,
  isRtlLocale,
  normalizeLocale,
  parseAcceptLanguage,
  pseudoLocalize,
  resolveLocale,
  setActiveCurrency,
  setActiveLocale,
  textDirection,
  commonRecord,
} from './index.ts';
import { APP_EN } from './locales/en/app.ts';
import { COMMON_EN } from './locales/en/common.ts';
import { MAIL_EN } from './locales/en/mail.ts';
import { OPENAPI_EN } from './locales/en/openapi.ts';
import { WORKER_EN } from './locales/en/worker.ts';

describe('locale matching and resolution', () => {
  it('normalizes exact tags, base language subtags, underscores, and en-XA', () => {
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('EN-us')).toBe('en');
    expect(normalizeLocale('en_GB')).toBe('en');
    expect(normalizeLocale('en-xa')).toBe(PSEUDO_LOCALE);
    expect(normalizeLocale('en-XA', { allowPseudo: false })).toBe('en');
    expect(normalizeLocale('fr-FR')).toBeNull();
    expect(normalizeLocale('*')).toBeNull();
    expect(normalizeLocale('')).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
  });

  it('parses RFC 9110 Accept-Language quality weights and ignores q=0', () => {
    expect(parseAcceptLanguage('de-DE, de;q=0.9, en-US;q=0.8, en;q=0.7')).toBe('en');
    expect(parseAcceptLanguage('en;q=0, fr;q=1')).toBeNull();
    expect(parseAcceptLanguage('en-XA;q=1, en;q=0.5')).toBe(PSEUDO_LOCALE);
    expect(parseAcceptLanguage('en;q=0.5, en-XA;q=0.9')).toBe(PSEUDO_LOCALE);
    expect(parseAcceptLanguage('')).toBeNull();
  });

  it('resolves override -> user -> organization -> Accept-Language -> default', () => {
    expect(
      resolveLocale({
        override: 'en-XA',
        userLocale: 'en',
        organizationLocale: 'en',
        acceptLanguage: 'en-US',
      }),
    ).toBe(PSEUDO_LOCALE);
    expect(
      resolveLocale({
        override: null,
        userLocale: 'en-XA',
        organizationLocale: 'en',
        acceptLanguage: 'en',
      }),
    ).toBe(PSEUDO_LOCALE);
    expect(
      resolveLocale({
        userLocale: 'zz-ZZ',
        organizationLocale: 'en-XA',
        acceptLanguage: 'en',
      }),
    ).toBe(PSEUDO_LOCALE);
    expect(
      resolveLocale({
        userLocale: null,
        organizationLocale: null,
        acceptLanguage: 'fr, en-XA;q=0.8',
      }),
    ).toBe(PSEUDO_LOCALE);
    expect(resolveLocale({ acceptLanguage: 'fr-FR, ja;q=0.5' })).toBe(DEFAULT_LOCALE);
  });

  it('detects right-to-left languages and maps en-XA to en for Intl APIs', () => {
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('he-IL')).toBe(true);
    expect(isRtlLocale('fa')).toBe(true);
    expect(isRtlLocale('en')).toBe(false);
    expect(isRtlLocale('en-XA')).toBe(false);
    expect(textDirection('ar-SA')).toBe('rtl');
    expect(textDirection('en-US')).toBe('ltr');
    expect(intlLocaleOf('en-XA')).toBe('en');
    expect(intlLocaleOf('de-DE')).toBe('de-DE');
  });
});

describe('pseudoLocalize', () => {
  it('accents letters, wraps in brackets, and expands copy by roughly 35%', () => {
    const out = pseudoLocalize('Save organization preferences');
    expect(out.startsWith('[')).toBe(true);
    expect(out.endsWith(']')).toBe(true);
    expect(out).not.toContain('Save');
    expect(out.length).toBeGreaterThanOrEqual(
      Math.ceil('Save organization preferences'.length * 1.3),
    );
  });

  it('preserves ICU placeholders, plural selectors, template tokens, tags, and entities', () => {
    const msg = 'The link works for {minutes, plural, one {# minute} other {# minutes}}.';
    const pseudo = pseudoLocalize(msg);
    expect(pseudo).toContain('{minutes, plural, one {# ');
    expect(pseudo).toContain('other {# ');
    const formattedOne = formatIcu(msg, PSEUDO_LOCALE, { minutes: 1 });
    const formattedMany = formatIcu(msg, PSEUDO_LOCALE, { minutes: 15 });
    expect(formattedOne).toContain('1 ');
    expect(formattedMany).toContain('15 ');
    expect(formattedOne).not.toBe(formattedMany);

    const tokenMsg = 'Welcome to {{APP_NAME}} &amp; <strong>team</strong> {name}';
    const tokenPseudo = pseudoLocalize(tokenMsg);
    expect(tokenPseudo).toContain('{{APP_NAME}}');
    expect(tokenPseudo).toContain('&amp;');
    expect(tokenPseudo).toContain('<strong>');
    expect(tokenPseudo).toContain('</strong>');
    expect(tokenPseudo).toContain('{name}');
  });

  it('leaves punctuation-only strings unchanged', () => {
    expect(pseudoLocalize('—')).toBe('—');
    expect(pseudoLocalize('123')).toBe('123');
    expect(pseudoLocalize('{count}')).toBe('{count}');
  });
});

describe('translator and runtime store', () => {
  it('formats ICU messages and tracks active locale/currency', () => {
    const translator = createTranslator(
      { en: { greeting: 'Hello {name}', items: '{n, plural, one {# item} other {# items}}' } },
      getActiveLocale,
    );
    expect(translator.t('greeting', { name: 'Ana' })).toBe('Hello Ana');
    expect(translator.t('items', { n: 1 })).toBe('1 item');
    expect(translator.t('items', { n: 4 })).toBe('4 items');
    expect(translator.raw('greeting')).toBe('Hello {name}');
    try {
      setActiveLocale(PSEUDO_LOCALE);
      setActiveCurrency('eur');
      expect(getActiveLocale()).toBe(PSEUDO_LOCALE);
      expect(getActiveCurrency()).toBe('EUR');
      expect(translator.t('greeting', { name: 'Ana' })).toContain('Ana');
      expect(translator.t('greeting', { name: 'Ana' }).startsWith('[')).toBe(true);
    } finally {
      setActiveLocale(DEFAULT_LOCALE, false);
      setActiveCurrency(DEFAULT_CURRENCY);
    }
  });
});

describe('message catalog integrity', () => {
  const catalogs = [
    ['common', COMMON_EN],
    ['app', APP_EN],
    ['mail', MAIL_EN],
    ['worker', WORKER_EN],
    ['openapi', OPENAPI_EN],
  ] as const;

  it('compiles every English and en-XA message across all 5 catalogs as valid ICU MessageFormat', () => {
    expect(APP_LOCALES).toContain('en');
    for (const [name, catalog] of catalogs) {
      const entries = Object.entries(catalog);
      expect(entries.length, `${name} catalog should not be empty`).toBeGreaterThan(0);
      for (const [id, template] of entries) {
        expect(() => new IntlMessageFormat(template, 'en'), `${name}:${id} (en)`).not.toThrow();
        expect(
          () => new IntlMessageFormat(pseudoLocalize(template), 'en'),
          `${name}:${id} (en-XA)`,
        ).not.toThrow();
      }
    }
  });

  it('reads dynamic translated strings from commonRecord proxies when locale switches', () => {
    const labels = commonRecord({ owner: 'role.owner', admin: 'role.admin' });
    expect(labels.owner).toBe('Owner');
    expect(Object.entries(labels)).toEqual([
      ['owner', 'Owner'],
      ['admin', 'Admin'],
    ]);
    try {
      setActiveLocale(PSEUDO_LOCALE);
      expect(labels.owner.startsWith('[')).toBe(true);
      expect(labels.owner).not.toBe('Owner');
      expect({ ...labels }.admin.startsWith('[')).toBe(true);
    } finally {
      setActiveLocale(DEFAULT_LOCALE, false);
    }
  });
});
