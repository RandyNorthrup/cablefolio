// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { IntlMessageFormat } from 'intl-messageformat';

// Shared internationalization core.
//
// Runs identically under Node 24, browsers (Vite), and Cloudflare workerd.
// All messages use ICU MessageFormat compiled lazily and cached per
// (locale, template). The `en-XA` pseudo-locale accents ASCII letters outside
// ICU placeholders/keywords/tags and expands copy by ~35% so untranslated
// strings and tight layouts are caught mechanically without shipping a
// duplicated catalog.

/** Production translation catalogs compiled into the bundle. */
export const APP_LOCALES = ['en'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

/** Built-in pseudo-locale for layout checks (~35% expanded, accented Latin). */
export const PSEUDO_LOCALE = 'en-XA' as const;

/** Every locale tag accepted by runtime resolution (catalogs plus pseudo-locale). */
export const SUPPORTED_LOCALES = ['en', PSEUDO_LOCALE] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = 'en';
export const DEFAULT_CURRENCY = 'USD';

/** Display names shown in the language selector (in each language's own name). */
export const LOCALE_LABELS: Readonly<Record<AppLocale, string>> = {
  en: 'English',
};

/** Common ISO-4217 currencies offered in organization preferences; any valid 3-letter code is accepted. */
export const COMMON_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  'JPY',
  'SEK',
  'NOK',
  'DKK',
  'MXN',
  'BRL',
  'SGD',
  'HKD',
  'INR',
] as const;

/** Language subtags that read right-to-left (BCP-47 base subtag, lowercase). */
const RTL_LANGUAGES: ReadonlySet<string> = new Set([
  'ar',
  'dv',
  'fa',
  'he',
  'iw',
  'ku',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi',
]);

const LOCALE_CACHE_MAX = 4096;
const PSEUDO_EXPANSION_NUMERATOR = 7;
const PSEUDO_EXPANSION_DENOMINATOR = 20; // 7 / 20 = 35%
const ASCII_LETTER = /[A-Za-z]/u;
const QUALITY_PREFIX = 'q=';
const PSEUDO_PAD = 'ḗẋŧŕá ';
const ICU_SPECIAL = /[{']/u;
const HTML_ENTITY_MAX_LENGTH = 10;

const PSEUDO_CHARS: Readonly<Record<string, string>> = {
  a: 'á',
  b: 'ƀ',
  c: 'ç',
  d: 'ď',
  e: 'é',
  f: 'ƒ',
  g: 'ğ',
  h: 'ĥ',
  i: 'í',
  j: 'ĵ',
  k: 'ķ',
  l: 'ĺ',
  m: 'ḿ',
  n: 'ñ',
  o: 'ó',
  p: 'ƥ',
  q: 'ʠ',
  r: 'ŕ',
  s: 'ş',
  t: 'ŧ',
  u: 'ú',
  v: 'ṽ',
  w: 'ŵ',
  x: 'ẋ',
  y: 'ý',
  z: 'ž',
  A: 'Á',
  B: 'Ɓ',
  C: 'Ç',
  D: 'Ď',
  E: 'É',
  F: 'Ƒ',
  G: 'Ğ',
  H: 'Ĥ',
  I: 'Í',
  J: 'Ĵ',
  K: 'Ķ',
  L: 'Ĺ',
  M: 'Ḿ',
  N: 'Ñ',
  O: 'Ó',
  P: 'Ƥ',
  Q: 'Ɋ',
  R: 'Ŕ',
  S: 'Ş',
  T: 'Ŧ',
  U: 'Ú',
  V: 'Ṽ',
  W: 'Ŵ',
  X: 'Ẋ',
  Y: 'Ý',
  Z: 'Ž',
};

const COMPILED_CACHE = new Map<string, IntlMessageFormat>();

export type MessageCatalog = Readonly<Record<string, string>>;
export type MessageValues = Readonly<
  Record<string, string | number | boolean | Date | null | undefined>
>;

export interface LocaleMatchOptions {
  /** Allow the `en-XA` pseudo-locale (default true for runtime resolution). */
  readonly allowPseudo?: boolean;
}

export interface LocaleSources extends LocaleMatchOptions {
  /** Explicit URL/session override (used for pseudo-locale QC sweeps). */
  readonly override?: string | null;
  /** Signed-in user's saved profile locale preference. */
  readonly userLocale?: string | null;
  /** Active organization's default locale. */
  readonly organizationLocale?: string | null;
  /** HTTP `Accept-Language` header or comma-joined `navigator.languages`. */
  readonly acceptLanguage?: string | null;
}

/** Whether a BCP-47 locale tag reads right-to-left. */
export function isRtlLocale(locale: string): boolean {
  const base = locale.trim().toLowerCase().split(/[-_]/u, 1)[0] ?? '';
  return RTL_LANGUAGES.has(base);
}

/** HTML `dir` attribute value for a locale tag. */
export function textDirection(locale: string): 'ltr' | 'rtl' {
  return isRtlLocale(locale) ? 'rtl' : 'ltr';
}

/** Match an arbitrary BCP-47 tag to a supported locale, checking exact match before base subtag. */
export function normalizeLocale(
  tag: string | null | undefined,
  options: LocaleMatchOptions = {},
): SupportedLocale | null {
  if (tag === null || tag === undefined) {
    return null;
  }
  const cleaned = tag.trim().replaceAll('_', '-');
  if (cleaned === '' || cleaned === '*') {
    return null;
  }
  const lowered = cleaned.toLowerCase();
  const allowPseudo = options.allowPseudo ?? true;
  if (allowPseudo && lowered === PSEUDO_LOCALE.toLowerCase()) {
    return PSEUDO_LOCALE;
  }
  for (const supported of APP_LOCALES) {
    if (supported.toLowerCase() === lowered) {
      return supported;
    }
  }
  const base = lowered.split('-', 1)[0] ?? '';
  for (const supported of APP_LOCALES) {
    if (supported.toLowerCase().split('-', 1)[0] === base) {
      return supported;
    }
  }
  return null;
}

/** Parse an HTTP `Accept-Language` header (RFC 9110) into the highest-weighted supported locale. */
export function parseAcceptLanguage(
  header: string | null | undefined,
  options: LocaleMatchOptions = {},
): SupportedLocale | null {
  if (header === null || header === undefined || header.trim() === '') {
    return null;
  }
  const ranked: { readonly tag: string; readonly quality: number; readonly order: number }[] = [];
  for (const [order, raw] of header.split(',').entries()) {
    const [tagPart = '', ...params] = raw.split(';');
    const tag = tagPart.trim();
    if (tag === '') {
      continue;
    }
    let quality = 1;
    for (const param of params) {
      const trimmed = param.trim().toLowerCase();
      if (trimmed.startsWith(QUALITY_PREFIX)) {
        const parsed = Number(trimmed.slice(QUALITY_PREFIX.length));
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
          quality = parsed;
        }
      }
    }
    if (quality > 0) {
      ranked.push({ tag, quality, order });
    }
  }
  ranked.sort((a, b) => b.quality - a.quality || a.order - b.order);
  for (const entry of ranked) {
    const matched = normalizeLocale(entry.tag, options);
    if (matched !== null) {
      return matched;
    }
  }
  return null;
}

/**
 * Resolve the effective locale, in this order of precedence:
 * explicit override -> user profile -> organization default -> Accept-Language -> default ('en').
 */
export function resolveLocale(sources: LocaleSources): SupportedLocale {
  const options: LocaleMatchOptions =
    sources.allowPseudo === undefined ? {} : { allowPseudo: sources.allowPseudo };
  return (
    normalizeLocale(sources.override, options) ??
    normalizeLocale(sources.userLocale, options) ??
    normalizeLocale(sources.organizationLocale, options) ??
    parseAcceptLanguage(sources.acceptLanguage, options) ??
    DEFAULT_LOCALE
  );
}

/** Backing translation catalog locale (`en-XA` transforms the `en` catalog). */
export function baseLocaleOf(locale: SupportedLocale): AppLocale {
  return locale === PSEUDO_LOCALE ? DEFAULT_LOCALE : locale;
}

/** BCP-47 tag safe to pass to standard `Intl.*` constructors (`en-XA` -> `en`). */
export function intlLocaleOf(locale: string): string {
  return locale.trim().toLowerCase() === PSEUDO_LOCALE.toLowerCase() ? DEFAULT_LOCALE : locale;
}

/** Accent ASCII letters in a plain text span (no ICU syntax or markup inside). */
function accentPlain(text: string): { readonly out: string; readonly letters: number } {
  let out = '';
  let letters = 0;
  let index = 0;
  while (index < text.length) {
    const ch = text[index] ?? '';
    // Preserve simple HTML/XML tags (<br>, <a ...>) and entity references (&nbsp;).
    if (ch === '<') {
      const end = text.indexOf('>', index);
      if (end !== -1) {
        out += text.slice(index, end + 1);
        index = end + 1;
        continue;
      }
    }
    if (ch === '&') {
      const end = text.indexOf(';', index);
      if (end !== -1 && end - index <= HTML_ENTITY_MAX_LENGTH) {
        out += text.slice(index, end + 1);
        index = end + 1;
        continue;
      }
    }
    const mapped = PSEUDO_CHARS[ch];
    if (mapped === undefined) {
      out += ch;
    } else {
      out += mapped;
      letters += 1;
    }
    index += 1;
  }
  return { out, letters };
}

/** Skip past a balanced `{...}` ICU argument, accenting only inner plural/select branch bodies. */
function transformIcuArgument(
  source: string,
  openIndex: number,
): { readonly out: string; readonly nextIndex: number; readonly letters: number } {
  let index = openIndex + 1;
  const letters = 0;
  // Double-brace template placeholders ({{APP_NAME}}) stay verbatim.
  if (source[index] === '{') {
    const closeDouble = source.indexOf('}}', index + 1);
    if (closeDouble !== -1) {
      return {
        out: source.slice(openIndex, closeDouble + 2),
        nextIndex: closeDouble + 2,
        letters: 0,
      };
    }
  }
  let commaCount = 0;
  let out = '{';
  while (index < source.length) {
    const ch = source[index] ?? '';
    if (ch === '}') {
      return { out: `${out}}`, nextIndex: index + 1, letters };
    }
    if (ch === ',') {
      commaCount += 1;
      out += ch;
      index += 1;
      // After `var, plural,` or `var, select,` or `var, selectordinal,` branch bodies follow `{...}`.
      if (commaCount === 2) {
        const header = out.toLowerCase();
        const isBranching =
          header.includes(', plural,') ||
          header.includes(', select,') ||
          header.includes(', selectordinal,');
        if (isBranching) {
          const branchResult = transformBranchList(source, index);
          return {
            out: `${out}${branchResult.out}}`,
            nextIndex: branchResult.nextIndex,
            letters: letters + branchResult.letters,
          };
        }
      }
      continue;
    }
    out += ch;
    index += 1;
  }
  return { out, nextIndex: index, letters };
}

function transformBranchList(
  source: string,
  startIndex: number,
): { readonly out: string; readonly nextIndex: number; readonly letters: number } {
  let index = startIndex;
  let out = '';
  let letters = 0;
  while (index < source.length) {
    const ch = source[index] ?? '';
    if (ch === '}') {
      return { out, nextIndex: index + 1, letters };
    }
    if (ch === '{') {
      const inner = transformIcuSpan(source, index + 1, true);
      out += `{${inner.out}}`;
      letters += inner.letters;
      index = inner.nextIndex;
      continue;
    }
    // Selector keywords (`one`, `other`, `=0`, `offset:1`) stay untouched.
    out += ch;
    index += 1;
  }
  return { out, nextIndex: index, letters };
}

function transformIcuSpan(
  source: string,
  startIndex: number,
  stopAtBrace: boolean,
): { readonly out: string; readonly nextIndex: number; readonly letters: number } {
  let index = startIndex;
  let out = '';
  let letters = 0;
  let plain = '';

  const flushPlain = (): void => {
    if (plain !== '') {
      const accented = accentPlain(plain);
      out += accented.out;
      letters += accented.letters;
      plain = '';
    }
  };

  while (index < source.length) {
    const ch = source[index] ?? '';
    if (stopAtBrace && ch === '}') {
      flushPlain();
      return { out, nextIndex: index + 1, letters };
    }
    if (ch === "'") {
      flushPlain();
      const next = source[index + 1];
      if (next === "'") {
        out += "''";
        index += 2;
        continue;
      }
      if (next === '{' || next === '}' || (stopAtBrace && next === '#')) {
        const closeQuote = source.indexOf("'", index + 1);
        if (closeQuote !== -1) {
          out += source.slice(index, closeQuote + 1);
          index = closeQuote + 1;
          continue;
        }
      }
      out += "'";
      index += 1;
      continue;
    }
    if (stopAtBrace && ch === '#') {
      flushPlain();
      out += '#';
      index += 1;
      continue;
    }
    if (ch === '{') {
      flushPlain();
      const arg = transformIcuArgument(source, index);
      out += arg.out;
      letters += arg.letters;
      index = arg.nextIndex;
      continue;
    }
    plain += ch;
    index += 1;
  }
  flushPlain();
  return { out, nextIndex: index, letters };
}

/**
 * Pseudo-localize an ICU MessageFormat string for `en-XA`: accents human-readable
 * ASCII text, preserves ICU placeholders/selectors and markup, expands length by
 * ~35%, and wraps with `[...]` so unextracted copy stands out immediately.
 */
export function pseudoLocalize(template: string): string {
  if (!ASCII_LETTER.test(template)) {
    return template;
  }
  const transformed = transformIcuSpan(template, 0, false);
  if (transformed.letters === 0) {
    return template;
  }
  const extra = Math.max(
    1,
    Math.ceil((transformed.letters * PSEUDO_EXPANSION_NUMERATOR) / PSEUDO_EXPANSION_DENOMINATOR),
  );
  const pad = PSEUDO_PAD.repeat(Math.ceil(extra / PSEUDO_PAD.length))
    .slice(0, extra)
    .trimEnd();
  return pad === '' ? `[${transformed.out}]` : `[${transformed.out} ${pad}]`;
}

function compiledMessage(template: string, locale: SupportedLocale): IntlMessageFormat {
  const key = `${locale}\u0000${template}`;
  const cached = COMPILED_CACHE.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const source = locale === PSEUDO_LOCALE ? pseudoLocalize(template) : template;
  const compiled = new IntlMessageFormat(source, intlLocaleOf(locale));
  if (COMPILED_CACHE.size >= LOCALE_CACHE_MAX) {
    COMPILED_CACHE.clear();
  }
  COMPILED_CACHE.set(key, compiled);
  return compiled;
}

/** Format an ICU MessageFormat template for `locale` with typed runtime values. */
export function formatIcu(
  template: string,
  locale: SupportedLocale,
  values?: MessageValues,
): string {
  if (!ICU_SPECIAL.test(template)) {
    return locale === PSEUDO_LOCALE ? pseudoLocalize(template) : template;
  }
  const result = compiledMessage(template, locale).format(values);
  return typeof result === 'string'
    ? result
    : Array.isArray(result)
      ? result.map(String).join('')
      : String(result);
}

/** Typed translator over a per-locale catalog split (common, app, worker, mail, openapi). */
export interface Translator<T extends MessageCatalog> {
  readonly t: (id: keyof T & string, values?: MessageValues, locale?: SupportedLocale) => string;
  readonly raw: (id: keyof T & string, locale?: SupportedLocale) => string;
}

/** Build a typed ICU translator bound to a catalog map and default locale resolver. */
export function createTranslator<T extends MessageCatalog>(
  catalogs: Readonly<Record<AppLocale, T>>,
  defaultLocale: () => SupportedLocale = () => DEFAULT_LOCALE,
): Translator<T> {
  const lookup = (id: keyof T & string, resolved: SupportedLocale): string => {
    const entry = catalogs[baseLocaleOf(resolved)][id];
    if (entry === undefined) {
      throw new Error(`Missing i18n message "${id}" for locale "${resolved}"`);
    }
    return entry;
  };
  const raw = (id: keyof T & string, locale?: SupportedLocale): string =>
    lookup(id, locale ?? defaultLocale());
  const t = (id: keyof T & string, values?: MessageValues, locale?: SupportedLocale): string => {
    const resolved = locale ?? defaultLocale();
    return formatIcu(lookup(id, resolved), resolved, values);
  };
  return { t, raw };
}

/**
 * Wrap a map of domain keys -> catalog message IDs in a live Proxy so every
 * property access, `Object.entries`, `Object.values`, and spread reads the
 * translated string in the active locale with zero caller changes or casts.
 */
export function translatedRecord<
  C extends MessageCatalog,
  M extends Readonly<Record<string, keyof C & string>>,
>(keyMap: M, translator: Translator<C>): Readonly<{ readonly [K in keyof M]: string }> {
  const lookup = new Map<PropertyKey, keyof C & string>(Object.entries(keyMap));
  return new Proxy(keyMap, {
    get(target, prop, receiver): unknown {
      const id = lookup.get(prop);
      return id === undefined ? Reflect.get(target, prop, receiver) : translator.t(id);
    },
    getOwnPropertyDescriptor(target, prop) {
      const id = lookup.get(prop);
      if (id === undefined) {
        return Reflect.getOwnPropertyDescriptor(target, prop);
      }
      return { configurable: true, enumerable: true, value: translator.t(id), writable: false };
    },
  });
}
