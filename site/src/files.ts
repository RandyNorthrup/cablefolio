// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { escapeHtml } from '../../worker/report/escape.ts';
import { SITE } from '../config.ts';
import { SEARCH_TEXT_MAX_LENGTH, SECURITY_TXT_VALID_DAYS, SITE_NAME } from '../constants.ts';
import { DEFINITION } from '../content/pages.ts';
import { priceSummary } from '../content/plans.ts';
import { absolute, SITE_FILES, twinPath } from './paths.ts';
import type { Page, PageGroup } from './model.ts';

// The machine-readable files the site publishes beside its pages, each
// generated from the page list so none can leave a page out: sitemap.xml,
// robots.txt, llms.txt and llms-full.txt (llmstxt.org), security.txt
// (RFC 9116), humans.txt, the changelog's RSS and Atom feeds, and the help
// search index.

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const MILLISECONDS_PER_DAY = 86_400_000;

/** Every page search engines should index, in the page list's order. */
export function indexable(pages: readonly Page[]): Page[] {
  return pages.filter((page) => page.indexable);
}

/** sitemap.xml: every indexable page, its canonical URL, and the date its sources last changed. */
export function sitemapXml(pages: readonly Page[], lastmod: (page: Page) => string): string {
  const urls = indexable(pages).map(
    (page) =>
      `  <url><loc>${escapeHtml(absolute(page.path))}</loc><lastmod>${lastmod(page)}</lastmod></url>`,
  );
  return `${XML_DECLARATION}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

/** The crawlers robots.txt names one by one, so their access is explicit rather than implied. */
export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'Claude-SearchBot',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
] as const;

/** robots.txt: everything allowed to everyone, the AI crawlers named, and the sitemap. */
export function robotsTxt(): string {
  return [
    `# ${SITE_NAME} — ${SITE.origin}`,
    '# Everything on this site may be crawled, indexed, and used to answer questions about Cablefolio.',
    '# A plain-text summary for language models is at /llms.txt, and every page has a markdown twin.',
    '',
    'User-agent: *',
    'Allow: /',
    '',
    ...AI_CRAWLERS.flatMap((agent) => [`User-agent: ${agent}`, 'Allow: /', '']),
    `Sitemap: ${absolute(SITE_FILES.sitemap)}`,
    '',
  ].join('\n');
}

/** The llms.txt sections, in reading order. */
const LLMS_GROUPS: readonly PageGroup[] = [
  'Product',
  'Solutions',
  'Compare',
  'Help center',
  'Company',
  'Legal',
];
/** Groups llms.txt files under "Optional": a reader short of context can skip them. */
const OPTIONAL_GROUPS: ReadonlySet<PageGroup> = new Set<PageGroup>(['Legal']);

/** llms.txt (llmstxt.org): the site's name, what it is, and every page's markdown twin with a line about it. */
export function llmsTxt(pages: readonly Page[]): string {
  const listed = indexable(pages);
  const line = (page: Page) =>
    `- [${page.name}](${absolute(twinPath(page.path))}): ${page.description}`;
  const sections = LLMS_GROUPS.filter((group) => !OPTIONAL_GROUPS.has(group)).map((group) => {
    const members = listed.filter((page) => page.group === group);
    return members.length === 0
      ? ''
      : `## ${group}\n\n${members.map((page) => line(page)).join('\n')}`;
  });
  const optional = listed.filter((page) => OPTIONAL_GROUPS.has(page.group));
  return [
    `# ${SITE_NAME}`,
    `> ${DEFINITION}`,
    [
      `${SITE_NAME} is documentation, not monitoring: it never scans or polls a network. It is a web app that works offline on a phone. It is open source under the AGPL-3.0: the code is at ${SITE.sourceUrl}, and anybody can run it with every feature on, on their own Cloudflare account (${SITE.selfHostingUrl}). A paid hosted service is for people who would rather not run it. This site is ${SITE.origin}.`,
      `Pricing: ${priceSummary()} Support: ${SITE.supportEmail}. Every link below is the markdown twin of a page of this site; the full text of all of them is at ${absolute(SITE_FILES.llmsFull)}.`,
    ].join('\n\n'),
    ...sections.filter((section) => section !== ''),
    optional.length === 0 ? '' : `## Optional\n\n${optional.map((page) => line(page)).join('\n')}`,
  ]
    .filter((part) => part !== '')
    .join('\n\n')
    .concat('\n');
}

/** llms-full.txt: every indexable page's markdown twin, whole, each under its canonical URL. */
export function llmsFullTxt(pages: readonly Page[]): string {
  const parts = indexable(pages).map(
    (page) => `<!-- ${absolute(page.path)} -->\n\n${page.markdown.trim()}`,
  );
  return `# ${SITE_NAME}\n\n> ${DEFINITION}\n\n${parts.join('\n\n---\n\n')}\n`;
}

/** security.txt (RFC 9116), valid for SECURITY_TXT_VALID_DAYS from the build. */
export function securityTxt(now: Date): string {
  const expires = new Date(
    now.getTime() + SECURITY_TXT_VALID_DAYS * MILLISECONDS_PER_DAY,
  ).toISOString();
  return [
    `Contact: ${SITE.sourceUrl}/security/advisories/new`,
    `Contact: mailto:${SITE.supportEmail}`,
    `Contact: ${absolute('/support/')}`,
    `Expires: ${expires}`,
    'Preferred-Languages: en',
    `Canonical: ${absolute(SITE_FILES.securityTxt)}`,
    `Policy: ${absolute('/security/')}#report-a-vulnerability`,
    '',
  ].join('\n');
}

/** humans.txt: who makes the site, and how. */
export function humansTxt(lastUpdate: string): string {
  return [
    '/* TEAM */',
    `Maker: ${SITE.owner}`,
    `Contact: ${SITE.supportEmail}`,
    '',
    '/* SITE */',
    `Last update: ${lastUpdate}`,
    'Language: English',
    'Standards: HTML, CSS, schema.org, llms.txt; WCAG 2.2 AA is the aim (see /accessibility/)',
    'Components: React (rendered at build time), Vite, Cloudflare Workers, D1, Turnstile',
    'Software: TypeScript, Playwright, axe-core, Vitest',
    `Source: ${SITE.sourceUrl}`,
    '',
  ].join('\n');
}

/** One release in the feeds: its version, its date, where it is on /changelog/, and its notes as HTML. */
export interface FeedEntry {
  readonly version: string;
  readonly date: string;
  readonly anchor: string;
  readonly html: string;
}

const FEED_TITLE = `${SITE_NAME} changelog`;

/** The changelog as RSS 2.0. */
export function rssFeed(entries: readonly FeedEntry[]): string {
  const items = entries.map((entry) => {
    const link = `${absolute('/changelog/')}#${entry.anchor}`;
    return [
      '    <item>',
      `      <title>${escapeHtml(`${SITE_NAME} ${entry.version}`)}</title>`,
      `      <link>${escapeHtml(link)}</link>`,
      `      <guid isPermaLink="true">${escapeHtml(link)}</guid>`,
      `      <pubDate>${new Date(`${entry.date}T00:00:00Z`).toUTCString()}</pubDate>`,
      `      <description>${escapeHtml(entry.html)}</description>`,
      '    </item>',
    ].join('\n');
  });
  return [
    XML_DECLARATION,
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeHtml(FEED_TITLE)}</title>`,
    `    <link>${escapeHtml(absolute('/changelog/'))}</link>`,
    `    <atom:link href="${escapeHtml(absolute(SITE_FILES.rss))}" rel="self" type="application/rss+xml"/>`,
    `    <description>${escapeHtml(`What changed in each ${SITE_NAME} release.`)}</description>`,
    '    <language>en</language>',
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** The changelog as Atom. */
export function atomFeed(entries: readonly FeedEntry[]): string {
  const updated = entries[0]?.date ?? '1970-01-01';
  const items = entries.map((entry) => {
    const link = `${absolute('/changelog/')}#${entry.anchor}`;
    return [
      '  <entry>',
      `    <title>${escapeHtml(`${SITE_NAME} ${entry.version}`)}</title>`,
      `    <link href="${escapeHtml(link)}"/>`,
      `    <id>${escapeHtml(link)}</id>`,
      `    <updated>${entry.date}T00:00:00Z</updated>`,
      `    <content type="html">${escapeHtml(entry.html)}</content>`,
      '  </entry>',
    ].join('\n');
  });
  return [
    XML_DECLARATION,
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${escapeHtml(FEED_TITLE)}</title>`,
    `  <link href="${escapeHtml(absolute('/changelog/'))}"/>`,
    `  <link rel="self" href="${escapeHtml(absolute(SITE_FILES.atom))}"/>`,
    `  <id>${escapeHtml(absolute('/changelog/'))}</id>`,
    `  <updated>${updated}T00:00:00Z</updated>`,
    `  <author><name>${escapeHtml(SITE_NAME)}</name></author>`,
    ...items,
    '</feed>',
    '',
  ].join('\n');
}

/** One page in the search index the help search reads. */
export interface SearchEntry {
  readonly title: string;
  readonly url: string;
  readonly group: string;
  readonly description: string;
  readonly text: string;
}

/** Markdown as words, for the search index: markup and link targets dropped. */
function words(markdown: string): string {
  return markdown
    .replaceAll(/\]\([^)]*\)/gu, ']')
    .replaceAll(/[#*_`>[\]|]/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

/** The help search's index: every indexable page, help articles first. */
export function searchIndex(pages: readonly Page[]): SearchEntry[] {
  const listed = indexable(pages);
  const ordered = [
    ...listed.filter((page) => page.group === 'Help center'),
    ...listed.filter((page) => page.group !== 'Help center'),
  ];
  return ordered.map((page) => ({
    title: page.name,
    url: page.path,
    group: page.group === 'Help center' ? page.kicker : page.group,
    description: page.description,
    text: words(page.markdown).slice(0, SEARCH_TEXT_MAX_LENGTH),
  }));
}
