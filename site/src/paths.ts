// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE } from '../config.ts';

// The site's addressing rules in one place: every page is a directory with a
// trailing slash (`/features/racks/` is dist/features/racks/index.html), its
// markdown twin drops the slash for `.md` (`/features/racks.md`, the home
// page's is `/index.md`), and its OG card is a PNG named after the path.

export const NOT_FOUND_PATH = '/404.html';
const ROOT = '/';

/** The canonical, absolute URL of a site path. */
export function absolute(path: string): string {
  return `${SITE.origin}${path}`;
}

/** Where a page's HTML is written under dist/. */
export function htmlFile(path: string): string {
  if (path === NOT_FOUND_PATH) {
    return '404.html';
  }
  return `${path.slice(1)}index.html`;
}

/** A page's markdown twin: `/features/racks/` → `/features/racks.md`, `/` → `/index.md`. */
export function twinPath(path: string): string {
  if (path === ROOT) {
    return '/index.md';
  }
  return `${path.slice(0, -1)}.md`;
}

/** A page's OG card: `/` → `/og/home.png`, `/features/racks/` → `/og/features-racks.png`. */
export function ogImagePath(path: string): string {
  if (path === ROOT) {
    return '/og/home.png';
  }
  const name = path
    .replaceAll(/^\/|\/$/gu, '')
    .replaceAll('/', '-')
    .replace(/\.html$/u, '');
  return `/og/${name}.png`;
}

/** Whether a page path is well formed: `/`, `/a/`, `/a/b/`, lower-case words and hyphens. */
export function isPagePath(path: string): boolean {
  return path === ROOT || /^\/(?:[a-z0-9-]+\/)+$/u.test(path);
}

/** The files the build writes beside the pages; a document may link to any of them. */
export const SITE_FILES = {
  sitemap: '/sitemap.xml',
  robots: '/robots.txt',
  llms: '/llms.txt',
  llmsFull: '/llms-full.txt',
  securityTxt: '/.well-known/security.txt',
  humans: '/humans.txt',
  rss: '/changelog/feed.xml',
  atom: '/changelog/atom.xml',
  searchIndex: '/help/search-index.json',
} as const;
