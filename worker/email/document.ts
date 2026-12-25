// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { isRtlLocale, type SupportedLocale } from '../../shared/i18n/core.ts';
import { escapeHtml } from '../report/escape.ts';

// The HTML document every mail the Worker sends is written in (WCAG 2.2 AA in
// the emails): its language, the subject as its title, a real heading, then
// paragraphs, lists, and links written out as their action, in one plain style
// that every mail client shows. The templates (worker/email/templates.ts), the
// expiry digest (worker/digest/compose.ts), and the public website's
// notifications to the owner (site/worker/notify.ts) all draw in it, so it
// imports nothing heavier than the escaper.

/** The production locales a mail can be written in. */
export { APP_LOCALES as MAIL_LOCALES } from '../../shared/i18n/core.ts';
export type MailLocale = SupportedLocale;

export const STYLE = {
  body: 'margin:0;padding:24px;background:#ffffff;color:#1c2430;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif',
  heading: 'font-size:1.4rem;margin:0 0 16px',
  paragraph: 'margin:0 0 16px',
  link: 'color:#0b57d0;font-weight:600',
  small: 'margin:0 0 16px;color:#4b5563;font-size:0.9rem',
} as const;

/** A paragraph of plain text as the mails write it, its line breaks kept. */
export function paragraphHtml(line: string, style: string = STYLE.paragraph): string {
  return `<p style="${style}">${escapeHtml(line).replaceAll('\n', '<br>')}</p>`;
}

/** A link written out as its action, as the mails write one. */
export function linkHtml(href: string, text: string): string {
  return `<a style="${STYLE.link}" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
}

/**
 * The HTML document every mail is: its language, the subject as its title, a
 * real heading, then `content` (already HTML), in the mails' one style. The
 * expiry digest (worker/digest/compose.ts) writes its lists into it too.
 */
export function mailDocument(
  locale: MailLocale,
  subject: string,
  heading: string,
  content: readonly string[],
): string {
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  return [
    `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(subject)}</title></head>`,
    `<body style="${STYLE.body}"><main>`,
    `<h1 style="${STYLE.heading}">${escapeHtml(heading)}</h1>`,
    ...content,
    '</main></body></html>',
  ].join('');
}

/** The mails' styles a caller outside the templates draws with: a section heading and a list. */
export const MAIL_STYLE = {
  section: 'font-size:1.1rem;margin:24px 0 8px',
  list: 'margin:0 0 16px;padding-left:20px',
  item: 'margin:0 0 8px',
  small: STYLE.small,
  paragraph: STYLE.paragraph,
} as const;
