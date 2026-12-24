// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ICON_PATHS } from '../../shared/icons.ts';
import { escapeHtml } from '../../worker/report/escape.ts';
import { OG_HEIGHT, OG_WIDTH, SITE_NAME } from '../constants.ts';
import type { Page } from './model.ts';

// A page's Open Graph card, 1200 × 630: the brand mark and name, the page's
// kicker and name, the start of its description, and its address. It is a small
// self-contained HTML document that site/scripts/build.ts draws to PNG in a
// headless browser, one per page. The colors are the app's dark theme
// (src/styles/tokens.css) with its accent, so every card reads in a light or a
// dark feed.

const COLORS = {
  background: '#0b1016',
  surface: '#151c26',
  text: '#e8ecf2',
  muted: '#9ba6b6',
  accent: '#2457d6',
  accentText: '#8ab4ff',
} as const;

/** A card's description is cut to this many characters, at a word. */
const DESCRIPTION_MAX = 150;
/** A name longer than this is set a size smaller, so it stays on two lines. */
const LONG_NAME = 40;

function shorten(text: string): string {
  if (text.length <= DESCRIPTION_MAX) {
    return text;
  }
  const cut = text.slice(0, DESCRIPTION_MAX);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export function ogCardHtml(page: Pick<Page, 'name' | 'kicker' | 'description' | 'path'>): string {
  const address = `cablefolio.com${page.path === '/' ? '' : page.path}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
html,body{width:${String(OG_WIDTH)}px;height:${String(OG_HEIGHT)}px}
body{font-family:-apple-system,'Segoe UI Variable','Segoe UI',system-ui,roboto,'Helvetica Neue',arial,sans-serif;
background:radial-gradient(circle at 85% 15%,#173162 0,${COLORS.background} 55%);color:${COLORS.text};
display:flex;flex-direction:column;justify-content:space-between;padding:72px 80px}
.brand{display:flex;align-items:center;gap:20px;font-size:40px;font-weight:700;letter-spacing:-0.01em}
.mark{width:64px;height:64px;border-radius:14px;background:${COLORS.accent};display:grid;place-items:center}
.kicker{font-size:28px;font-weight:650;color:${COLORS.accentText};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:20px}
h1{font-size:${page.name.length > LONG_NAME ? '60' : '76'}px;line-height:1.08;letter-spacing:-0.02em;max-width:1040px}
p{font-size:30px;line-height:1.4;color:${COLORS.muted};margin-top:24px;max-width:1000px}
.address{font-size:26px;color:${COLORS.muted};border-top:2px solid ${COLORS.surface};padding-top:24px}
</style></head><body>
<div class="brand"><span class="mark"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON_PATHS.layers}"/></svg></span>${escapeHtml(SITE_NAME)}</div>
<div><div class="kicker">${escapeHtml(page.kicker)}</div><h1>${escapeHtml(page.name)}</h1><p>${escapeHtml(shorten(page.description))}</p></div>
<div class="address">${escapeHtml(address)}</div>
</body></html>`;
}
