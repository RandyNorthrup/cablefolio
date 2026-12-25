// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { escapeHtml } from '../../../worker/report/escape.ts';
import { OG_HEIGHT, OG_WIDTH, SITE_NAME, TURNSTILE_SCRIPT_URL } from '../../constants.ts';
import { THEME_BOOT_SCRIPT } from '../../theme-boot.ts';
import { absolute, ogImagePath, SITE_FILES, twinPath } from '../paths.ts';
import type { JsonLd, Page } from '../model.ts';

// A page's <head>, written as a string rather than through React: it holds the
// inline theme script and the JSON-LD block, which React would only write
// through dangerouslySetInnerHTML. Every value is escaped with the app's own
// HTML escaper (worker/report/escape.ts); the two scripts are constants or
// JSON whose `<` is escaped, so neither can close its <script> early.

export interface HeadAssets {
  /** The hashed stylesheet and script under /assets/, from the client build. */
  readonly style: string;
  readonly script: string;
}

/** The page colors behind the browser's own chrome, light and dark (src/styles/tokens.css --color-bg). */
const THEME_COLORS = { light: '#f3f5f8', dark: '#0b1016' } as const;

/** JSON for a <script> block: `<` escaped so `</script>` cannot appear inside it. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', String.raw`\u003c`);
}

function meta(name: string, content: string): string {
  return `<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}">`;
}

function property(name: string, content: string): string {
  return `<meta property="${escapeHtml(name)}" content="${escapeHtml(content)}">`;
}

function link(rel: string, href: string, extra = ''): string {
  return `<link rel="${rel}" href="${escapeHtml(href)}"${extra}>`;
}

/** The page's whole <head>. */
export function renderHead(page: Page, graph: readonly JsonLd[], assets: HeadAssets): string {
  const canonical = absolute(page.path);
  const image = absolute(ogImagePath(page.path));
  const imageAlt = `${page.name} — ${SITE_NAME}`;
  const parts = [
    '<meta charset="utf-8">',
    meta('viewport', 'width=device-width, initial-scale=1'),
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<title>${escapeHtml(page.title)}</title>`,
    meta('description', page.description),
    meta('robots', page.indexable ? 'index, follow, max-image-preview:large' : 'noindex, follow'),
    meta('color-scheme', 'light dark'),
    `<meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)">`,
    `<meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)">`,
    link('stylesheet', assets.style),
    `<script type="module" src="${escapeHtml(assets.script)}"></script>`,
    link('icon', '/favicon.svg', ' type="image/svg+xml"'),
    link('apple-touch-icon', '/icons/icon-192.png'),
    ...(page.indexable
      ? [
          link('canonical', canonical),
          link('alternate', twinPath(page.path), ' type="text/markdown"'),
        ]
      : []),
    link(
      'alternate',
      SITE_FILES.rss,
      ` type="application/rss+xml" title="${SITE_NAME} changelog (RSS)"`,
    ),
    link(
      'alternate',
      SITE_FILES.atom,
      ` type="application/atom+xml" title="${SITE_NAME} changelog (Atom)"`,
    ),
    property('og:site_name', SITE_NAME),
    property('og:type', page.group === 'Help center' ? 'article' : 'website'),
    property('og:locale', 'en_US'),
    property('og:title', page.name),
    property('og:description', page.description),
    property('og:url', canonical),
    property('og:image', image),
    property('og:image:type', 'image/png'),
    property('og:image:width', String(OG_WIDTH)),
    property('og:image:height', String(OG_HEIGHT)),
    property('og:image:alt', imageAlt),
    meta('twitter:card', 'summary_large_image'),
    meta('twitter:title', page.name),
    meta('twitter:description', page.description),
    meta('twitter:image', image),
    meta('twitter:image:alt', imageAlt),
    ...(page.form === true
      ? [
          '<meta name="turnstile-site-key" content="">',
          `<script data-turnstile-api async defer src="${escapeHtml(TURNSTILE_SCRIPT_URL)}"></script>`,
        ]
      : []),
    `<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': graph })}</script>`,
  ];
  return `<head>${parts.join('')}</head>`;
}
