// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_LOCALE, isRtlLocale } from '../../shared/i18n/core.ts';
import { escapeHtml } from '../report/escape.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// The pages a one-time secret link answers with. They are the app's third
// anonymous surface, after sign-in and the share report, and the only one that
// ever shows a plaintext to someone with no account, so they are as small as a
// page can be. The expiry digest's unsubscribe page (worker/routes/digest.ts)
// is the same kind of page — one question and one button behind a signed link —
// so it is drawn here too: no script at all, one stylesheet allowed by its hash
// rather than by 'unsafe-inline', one form that may post only back to this
// origin, no images, no network, no framing. Every value is escaped.
//
// Why a press and a POST rather than showing the login on the first load: a
// link sent by chat or email is fetched by preview bots and mail scanners
// before the person sees it. They GET (or HEAD) the URL and never submit a
// form, so the first page only asks; the login is shown in the answer to the
// POST its own button sends, and the link is spent at that moment.

/** The stylesheet every once-page carries; the policy below allows exactly this text. */
const STYLE = [
  ':root{color-scheme:light dark}',
  'body{margin:0;padding:24px;font:16px/1.5 system-ui,sans-serif;color:#1c2430;background:#fff}',
  'main{max-width:36rem;margin:0 auto}',
  'a{color:#1d4ed8}',
  'button{min-height:44px;padding:0 20px;border:0;border-radius:6px;background:#1d4ed8;color:#fff;font:inherit;font-weight:600;cursor:pointer}',
  'button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}',
  'dl{display:grid;gap:4px 16px;grid-template-columns:max-content 1fr}',
  'dt{font-weight:600}',
  'dd{margin:0;min-width:0}',
  '.value{font:1.1em/1.4 ui-monospace,monospace;user-select:all;overflow-wrap:anywhere}',
  '.warn{padding:12px;border-left:4px solid #b45309;background:#fef3c7}',
  '.foot{margin-top:32px;font-size:14px}',
  '@media (prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}a{color:#93c5fd}.warn{background:#3b2a07}}',
].join('');

let styleSource: Promise<string> | null = null;

/** The policy's source for the stylesheet: its SHA-256, computed once per isolate. */
async function styleHashSource(): Promise<string> {
  styleSource ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(STYLE))
    .then((digest) => `'sha256-${btoa(String.fromCodePoint(...new Uint8Array(digest)))}'`);
  return await styleSource;
}

/**
 * The once-page's Content-Security-Policy: nothing by default, the one
 * stylesheet by hash, a form that posts only to this origin, never framed,
 * and no `<base>` that could redirect that form.
 */
export async function oncePagePolicy(): Promise<string> {
  return `default-src 'none'; style-src ${await styleHashSource()}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
}

/** The two links every once-page ends with: what the app records, and how it is built for everyone. */
const FOOT =
  '<p class="foot"><a href="/privacy">Privacy notice</a> · <a href="/accessibility">Accessibility</a></p>';

/**
 * A once-page as the response: its policy, nothing kept anywhere, out of
 * every index, no referrer. The secret-link routes and the digest's
 * unsubscribe page both answer through this.
 */
export async function onceAnswer(
  c: Context<AppEnv>,
  title: string,
  bodyHtml: string,
  status: ContentfulStatusCode,
): Promise<Response> {
  c.header('Content-Security-Policy', await oncePagePolicy());
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Referrer-Policy', 'no-referrer');
  return c.html(oncePage(c.env.APP_NAME, title, bodyHtml, c.get('locale')), status);
}

/** A once-page: `title` is plain text, `bodyHtml` is markup the caller built from escaped values. */
export function oncePage(
  appName: string,
  title: string,
  bodyHtml: string,
  locale: string = DEFAULT_LOCALE,
): string {
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  return `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)} · ${escapeHtml(appName)}</title><style>${STYLE}</style></head><body><main><h1>${escapeHtml(title)}</h1>${bodyHtml}${FOOT}</main></body></html>`;
}

/** The first page: what the link is, that it works once, and the button that shows it. */
export function revealPromptBody(expiresOn: string): string {
  return [
    '<p>Someone sent you a stored login. It can be shown <strong>once</strong>: when you press the button, it appears on this page and the link stops working.</p>',
    '<p>Have somewhere safe to keep it first, such as a password manager — it cannot be shown again.</p>',
    `<p>This link stops working on ${escapeHtml(expiresOn)} if it is not opened.</p>`,
    '<form method="post"><button type="submit">Show the login</button></form>',
  ].join('');
}

/** What the reveal shows: the login's name, its username when it has one, and its password. */
export interface RevealedLogin {
  readonly name: string;
  readonly username: string;
  readonly password: string;
}

/** The answer to the press: the login, once, under a warning that this is the only time. */
export function revealedBody(login: RevealedLogin): string {
  const rows = [
    login.username === ''
      ? ''
      : `<dt>Username</dt><dd><span class="value">${escapeHtml(login.username)}</span></dd>`,
    `<dt>Password</dt><dd><span class="value">${escapeHtml(login.password)}</span></dd>`,
  ].join('');
  return [
    `<p>${escapeHtml(login.name)}</p>`,
    `<dl>${rows}</dl>`,
    '<p class="warn"><strong>Copy it now.</strong> This is the only time it is shown: the link no longer works, and reloading this page will not show it again.</p>',
  ].join('');
}

/** Every refusal reads the same, so the page never says whether a link was unknown, used, or out of date. */
export const REFUSED_TITLE = 'This link is not available';
export const REFUSED_BODY =
  '<p>This link has already been opened, has expired, was withdrawn, or never existed. A one-time link shows its login once. Ask whoever sent it to send a new one.</p>';
export const BUSY_TITLE = 'Too many requests';
export const BUSY_BODY = '<p>Too many links have been opened from here. Try again later.</p>';
export const CROSS_SITE_TITLE = 'Open the link itself';
export const CROSS_SITE_BODY =
  '<p>The login can only be shown from the page its link opens. Open the link you were sent and press the button there.</p>';
export const UNAVAILABLE_TITLE = 'Not available right now';
export const UNAVAILABLE_BODY =
  '<p>The login cannot be opened at the moment. The link has not been used up: try it again later.</p>';
