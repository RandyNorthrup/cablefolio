// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_LOCALE, isRtlLocale, normalizeLocale } from '../../shared/i18n/core.ts';
import { tWorker } from '../i18n.ts';
import { escapeHtml } from './escape.ts';

// The two things every HTML answer from a report route needs: the policy
// the document is served under, and a small standalone page for the times
// there is no report to show. Both the signed-in report routes
// (worker/routes/reports.ts) and the anonymous share route
// (worker/routes/shares.ts) use them, so a shared report is served under
// exactly the policy a signed-in one is.

/**
 * The report document's own Content-Security-Policy. It needs its inline
 * stylesheet and its data: thumbnails and nothing else: no scripts, no
 * network, no framing, no form target. `default-src 'none'` is what makes
 * that a rule rather than a habit.
 */
export const REPORT_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'";

/**
 * The colors every page of the report family is painted with — the report, its
 * photo gallery, and the message pages — as custom properties. The light
 * palette always applies, and it is what prints: the PDF is rendered as print,
 * so it never changes with a reader's setting. On a screen whose reader has
 * chosen dark, the app's own dark palette (src/styles/tokens.css) takes over,
 * so a share link opened on a phone at night is not a white page in a dark
 * room. The drawings follow it: the maps read the app's own `--map-*`
 * properties (shared/topology.ts, src/styles/tokens.css) and the rack and floor
 * drawings the palette's own (drawings.ts), each with its light value as the
 * fallback. They used to keep their light paint on a light tile, and a dark
 * report was a run of glaring white panels. `--tile` stays light for the QR
 * codes alone: a code needs its light ground to scan.
 */
export const REPORT_PALETTE = `
  :root { color-scheme: light; --text: #1c2430; --bg: #fff; --page: #f3f5f8; --muted: #4b5563; --faint: #6b7280; --line: #c9d0da; --fill: #eef1f5; --soft: #f7f8fa; --link: #1d47b3; --info: #2457d6; --info-bg: #e7eefc; --warn: #b7791a; --warn-bg: #fdf3e3; --danger: #c62828; --danger-bg: #fdecec; --ok: #1b7f3b; --tile: #fff; --accent-soft: #e7ecfa; }
  @media screen and (prefers-color-scheme: dark) {
    :root { color-scheme: dark; --text: #e8ecf2; --bg: #151c26; --page: #0b1016; --muted: #9ba6b6; --faint: #8a95a5; --line: #2f3a48; --fill: #1f2834; --soft: #19212c; --link: #a7c6ff; --info: #8ab4ff; --info-bg: #172640; --warn: #f4b95a; --warn-bg: #33260c; --danger: #ff8a80; --danger-bg: #3a1d1d; --ok: #6fd48f; --tile: #f7f8fa; --accent-soft: #172640; --map-bg: #151c26; --map-node-fill: #263040; --map-node-stroke: #3c4756; --map-text: #e8ecf2; --map-muted: #9ba6b6; --map-group-fill: #1f2834; --map-group-stroke: #4c5668; --map-group-child-stroke: #3c4756; }
  }
`;

/** The message page's own rules on top of the palette: one readable column. */
const MESSAGE_STYLE = `${REPORT_PALETTE}
  body { margin: 0 auto; max-width: 40rem; padding: 24px; font: 16px/1.5 system-ui, sans-serif; color: var(--text); background: var(--bg); }
  html { background: var(--bg); }
  a { color: var(--link); text-underline-offset: 2px; }
`;

/**
 * A small, styled page for a browser that navigated somewhere and cannot
 * be given a report: a PDF that could not be rendered, a share link that
 * no longer opens. `bodyHtml` is already-escaped markup built by the
 * caller; `title` is plain text and is escaped here.
 */
export function messagePage(
  title: string,
  bodyHtml: string,
  locale: string = DEFAULT_LOCALE,
): string {
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  return `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title><style>${MESSAGE_STYLE}</style></head><body><h1>${escapeHtml(title)}</h1>${bodyHtml}</body></html>`;
}

/**
 * The line a shared copy opens with ("Shared read-only copy · expires …"),
 * followed by the two pages someone opening a link with no account is owed:
 * what the app records about them, and how it is built for everyone. Nothing
 * when `banner` is empty — a signed-in copy has no banner. The report and its
 * photo gallery both draw it, so the two cannot differ.
 */
export function sharedBannerHtml(banner: string, locale: string = DEFAULT_LOCALE): string {
  if (banner === '') {
    return '';
  }
  const resolved = normalizeLocale(locale) ?? DEFAULT_LOCALE;
  const privacy = escapeHtml(tWorker('page.privacy_notice', undefined, resolved));
  const accessibility = escapeHtml(tWorker('page.accessibility', undefined, resolved));
  return `<p class="banner">${escapeHtml(banner)} · <a href="/privacy">${privacy}</a> · <a href="/accessibility">${accessibility}</a></p>`;
}
