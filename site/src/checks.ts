// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { planMatrixDifferences } from '../../shared/plan-matrix.ts';
import { type TierConfig, TRIAL_PLAN_TIER } from '../../shared/schemas/organization.ts';
import { SITE, type SiteConfig } from '../config.ts';
import { OG_HEIGHT, OG_WIDTH } from '../constants.ts';
import { EXCLUDED_TERMS, KEYWORD_CLUSTERS } from '../content/keywords.ts';
import { PUBLISHED_PLANS, TRIAL_STAFF_SEATS } from '../content/plans.ts';
import { FORMER_NAME } from './documents.ts';
import { AI_CRAWLERS } from './files.ts';
import { NOT_FOUND_PATH, ogImagePath, twinPath } from './paths.ts';

// The site's own gate (npm run site:check, run by site/scripts/check.ts over
// site/dist after every build). It reads the built files, not the code that
// wrote them, and fails on:
//   - a page without a unique title, a description, a canonical URL, one h1,
//     or JSON-LD that parses into a schema.org graph;
//   - a page the sitemap or llms.txt leaves out (or lists that does not exist);
//   - an internal link, image, or anchor that leads nowhere, or a page
//     address without its trailing slash;
//   - a help article that maps to no guide or help file, or a guide file with
//     no article;
//   - a {{PLACEHOLDER}} left unfilled, or the app's former name;
//   - a keyword cluster whose pages do not carry its terms, or a monitoring
//     term in any title or description;
//   - a duplicate id, an image without alt text, a missing or mis-sized OG card;
//   - sign-up opened while the terms still lack the law or the address they name.

export interface BuiltFiles {
  /** Text files under dist/ by path (no leading slash): pages, twins, feeds, sitemap, robots, llms. */
  readonly text: ReadonlyMap<string, string>;
  /** Every other file under dist/, by path. */
  readonly binary: ReadonlySet<string>;
  /** A PNG's size from its header, or null when the file is not a PNG. */
  readonly pngSize: (path: string) => { readonly width: number; readonly height: number } | null;
  /** Whether a repository file exists (a help article's source). */
  readonly sourceExists: (file: string) => boolean;
  /** Every guide and help-only Markdown file, repository-relative. */
  readonly articleSources: readonly string[];
}

export interface PageFacts {
  readonly path: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly canonical: string | null;
  readonly robots: string | null;
  readonly lang: string | null;
  readonly h1: readonly string[];
  readonly jsonLd: readonly string[];
  readonly ids: readonly string[];
  readonly links: readonly string[];
  readonly images: readonly string[];
  readonly imagesWithoutAlt: number;
  readonly twin: string | null;
  readonly source: string | null;
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
};

function decode(value: string): string {
  return value.replaceAll(
    /&(?:amp|lt|gt|quot|#39|#x27);/gu,
    (entity) => ENTITIES[entity] ?? entity,
  );
}

function first(html: string, pattern: RegExp): string | null {
  const value = pattern.exec(html)?.[1];
  return value === undefined ? null : decode(value);
}

function all(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) => decode(match[1] ?? ''));
}

/** The address a dist file serves: `features/racks/index.html` → `/features/racks/`. */
export function pathOfFile(file: string): string {
  if (file === 'index.html') {
    return '/';
  }
  if (file.endsWith('/index.html')) {
    return `/${file.slice(0, -'index.html'.length)}`;
  }
  return `/${file}`;
}

/** What the checks need to know about one HTML page. */
export function pageFacts(path: string, html: string): PageFacts {
  const srcsets = all(html, /\ssrcset="([^"]+)"/gu).flatMap((set) =>
    set.split(',').map((candidate) => candidate.trim().split(/\s+/u, 1)[0] ?? ''),
  );
  return {
    path,
    title: first(html, /<title>([^<]*)<\/title>/u),
    description: first(html, /<meta name="description" content="([^"]*)">/u),
    canonical: first(html, /<link rel="canonical" href="([^"]*)">/u),
    robots: first(html, /<meta name="robots" content="([^"]*)">/u),
    lang: first(html, /<html lang="([^"]*)">/u),
    h1: all(html, /<h1[^>]*>([\s\S]*?)<\/h1>/gu),
    jsonLd: [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu)].map(
      (match) => match[1] ?? '',
    ),
    ids: all(html, /\sid="([^"]+)"/gu),
    links: all(html, /\shref="([^"]+)"/gu),
    images: [...all(html, /\ssrc="([^"]+)"/gu), ...srcsets],
    imagesWithoutAlt: [...html.matchAll(/<img\b[^>]*>/gu)].filter((tag) => !/\salt="/u.test(tag[0]))
      .length,
    twin: first(html, /<link rel="alternate" href="([^"]*)" type="text\/markdown">/u),
    source: first(html, /\sdata-source="([^"]+)"/u),
  };
}

/** The dist file an internal address names, or null when it is not one of ours. */
export function fileOfAddress(address: string): { file: string; fragment: string } | null {
  let target = address;
  if (target.startsWith(SITE.origin)) {
    target = target.slice(SITE.origin.length) || '/';
  }
  if (!target.startsWith('/') || target.startsWith('//')) {
    return null;
  }
  const hash = target.indexOf('#');
  const fragment = hash === -1 ? '' : target.slice(hash + 1);
  const withoutHash = hash === -1 ? target : target.slice(0, hash);
  const pathOnly = withoutHash.split('?', 1)[0] ?? withoutHash;
  if (pathOnly.endsWith('/')) {
    return { file: `${pathOnly.slice(1)}index.html`, fragment };
  }
  return { file: pathOnly.slice(1), fragment };
}

function hasExtension(file: string): boolean {
  return /\.[a-z0-9]+$/u.test(file);
}

function checkGraph(page: PageFacts, problems: string[]): void {
  if (page.jsonLd.length === 0) {
    problems.push(`${page.path}: no JSON-LD`);
    return;
  }
  for (const block of page.jsonLd) {
    try {
      const parsed: unknown = JSON.parse(block);
      const graph: unknown =
        typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, '@graph') : undefined;
      const context: unknown =
        typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, '@context') : undefined;
      if (context !== 'https://schema.org' || !Array.isArray(graph) || graph.length === 0) {
        problems.push(`${page.path}: JSON-LD is not a schema.org @graph`);
      } else if (
        !graph.every(
          (node: unknown) =>
            typeof node === 'object' &&
            node !== null &&
            typeof Reflect.get(node, '@type') === 'string',
        )
      ) {
        problems.push(`${page.path}: a JSON-LD node has no @type`);
      }
    } catch {
      problems.push(`${page.path}: JSON-LD does not parse`);
    }
  }
}

const DESCRIPTION_MIN = 50;
const DESCRIPTION_MAX = 320;

function checkPage(page: PageFacts, files: BuiltFiles, problems: string[]): void {
  const indexable = page.robots?.startsWith('index') === true;
  if (page.title === null || page.title.trim() === '') {
    problems.push(`${page.path}: no title`);
  }
  if (
    page.description === null ||
    page.description.length < DESCRIPTION_MIN ||
    page.description.length > DESCRIPTION_MAX
  ) {
    problems.push(
      `${page.path}: the description is missing or not ${String(DESCRIPTION_MIN)}–${String(DESCRIPTION_MAX)} characters`,
    );
  }
  if (page.lang !== 'en') {
    problems.push(`${page.path}: <html lang> is not "en"`);
  }
  if (page.h1.length !== 1) {
    problems.push(`${page.path}: ${String(page.h1.length)} h1 headings, not one`);
  }
  if (page.robots === null) {
    problems.push(`${page.path}: no robots meta`);
  }
  checkGraph(page, problems);
  if (indexable) {
    if (page.canonical !== `${SITE.origin}${page.path}`) {
      problems.push(`${page.path}: the canonical URL is ${String(page.canonical)}`);
    }
    if (page.twin !== twinPath(page.path) || !files.text.has(twinPath(page.path).slice(1))) {
      problems.push(`${page.path}: no markdown twin at ${twinPath(page.path)}`);
    }
  } else if (page.path !== NOT_FOUND_PATH && !page.robots?.startsWith('noindex')) {
    problems.push(`${page.path}: neither indexable nor noindex`);
  }
  const card = files.pngSize(ogImagePath(page.path).slice(1));
  if (card?.width !== OG_WIDTH || card.height !== OG_HEIGHT) {
    problems.push(
      `${page.path}: no ${String(OG_WIDTH)}×${String(OG_HEIGHT)} OG card at ${ogImagePath(page.path)}`,
    );
  }
  const seen = new Set<string>();
  for (const id of page.ids) {
    if (seen.has(id)) {
      problems.push(`${page.path}: the id "${id}" is used twice`);
    }
    seen.add(id);
  }
  if (page.imagesWithoutAlt > 0) {
    problems.push(`${page.path}: ${String(page.imagesWithoutAlt)} image(s) without alt text`);
  }
}

function checkLinks(
  pages: ReadonlyMap<string, PageFacts>,
  files: BuiltFiles,
  problems: string[],
): void {
  for (const page of pages.values()) {
    for (const address of [...page.links, ...page.images]) {
      if (address.startsWith('#')) {
        if (address.length > 1 && !page.ids.includes(address.slice(1))) {
          problems.push(`${page.path}: the anchor ${address} names no element`);
        }
        continue;
      }
      const target = fileOfAddress(address);
      if (target === null) {
        continue;
      }
      if (!target.file.endsWith('index.html') && !hasExtension(target.file)) {
        problems.push(`${page.path}: ${address} has no trailing slash`);
        continue;
      }
      if (!files.text.has(target.file) && !files.binary.has(target.file)) {
        problems.push(`${page.path}: ${address} leads nowhere`);
        continue;
      }
      const linked = pages.get(pathOfFile(target.file));
      if (target.fragment !== '' && linked !== undefined && !linked.ids.includes(target.fragment)) {
        problems.push(`${page.path}: ${address} names no element on its page`);
      }
    }
  }
}

function checkListings(pages: readonly PageFacts[], files: BuiltFiles, problems: string[]): void {
  const listed = pages.filter((page) => page.robots?.startsWith('index') === true);
  const sitemap = files.text.get('sitemap.xml') ?? '';
  const locs = new Set(all(sitemap, /<loc>([^<]+)<\/loc>/gu));
  const expected = new Set(listed.map((page) => `${SITE.origin}${page.path}`));
  for (const url of expected) {
    if (!locs.has(url)) {
      problems.push(`sitemap.xml leaves out ${url}`);
    }
  }
  for (const url of locs) {
    if (!expected.has(url)) {
      problems.push(`sitemap.xml lists ${url}, which is not an indexable page`);
    }
  }
  if (!/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/u.test(sitemap)) {
    problems.push('sitemap.xml carries no lastmod dates');
  }
  const llms = files.text.get('llms.txt') ?? '';
  const full = files.text.get('llms-full.txt') ?? '';
  for (const page of listed) {
    if (!llms.includes(`(${SITE.origin}${twinPath(page.path)})`)) {
      problems.push(`llms.txt leaves out ${page.path}`);
    }
    if (!full.includes(`<!-- ${SITE.origin}${page.path} -->`)) {
      problems.push(`llms-full.txt leaves out ${page.path}`);
    }
  }
  const robots = files.text.get('robots.txt') ?? '';
  if (!robots.includes(`Sitemap: ${SITE.origin}/sitemap.xml`)) {
    problems.push('robots.txt does not name the sitemap');
  }
  for (const agent of AI_CRAWLERS) {
    if (!robots.includes(`User-agent: ${agent}\nAllow: /`)) {
      problems.push(`robots.txt does not allow ${agent}`);
    }
  }
  const security = files.text.get('.well-known/security.txt') ?? '';
  const expires = /^Expires: (?<at>\S+)$/mu.exec(security)?.groups?.['at'];
  if (
    !security.includes('Contact: ') ||
    expires === undefined ||
    Date.parse(expires) <= Date.now()
  ) {
    problems.push('security.txt has no Contact or no future Expires');
  }
}

function checkArticles(pages: readonly PageFacts[], files: BuiltFiles, problems: string[]): void {
  const mapped = new Set<string>();
  for (const page of pages.filter((each) => each.source !== null)) {
    const source = page.source ?? '';
    if (!files.sourceExists(source)) {
      problems.push(`${page.path}: its source ${source} does not exist`);
    }
    mapped.add(source);
  }
  for (const source of files.articleSources) {
    if (!mapped.has(source)) {
      problems.push(`${source} has no help center article`);
    }
  }
}

function checkWords(files: BuiltFiles, problems: string[]): void {
  for (const [file, text] of files.text) {
    if (/\{\{[A-Z][A-Z0-9_]*\}\}/u.test(text)) {
      problems.push(`${file}: an unfilled {{PLACEHOLDER}}`);
    }
    if (text.includes(FORMER_NAME)) {
      problems.push(`${file}: still says "${FORMER_NAME}"`);
    }
  }
}

function checkKeywords(pages: ReadonlyMap<string, PageFacts>, problems: string[]): void {
  for (const cluster of KEYWORD_CLUSTERS) {
    for (const path of cluster.pages) {
      const page = pages.get(path);
      if (page === undefined) {
        problems.push(`keyword cluster "${cluster.name}": ${path} does not exist`);
        continue;
      }
      const words = [page.title ?? '', page.description ?? '', ...page.h1].join(' ').toLowerCase();
      if (!cluster.terms.some((term) => words.includes(term))) {
        problems.push(`keyword cluster "${cluster.name}": ${path} carries none of its terms`);
      }
    }
  }
  for (const page of pages.values()) {
    const words = `${page.title ?? ''} ${page.description ?? ''}`.toLowerCase();
    for (const term of EXCLUDED_TERMS.filter((each) => words.includes(each))) {
      problems.push(`${page.path}: the title or description targets "${term}"`);
    }
  }
}

/** Every problem with a built site; an empty list is a pass. */
export function checkSite(files: BuiltFiles): string[] {
  const problems: string[] = [];
  const pages = new Map<string, PageFacts>();
  for (const [file, text] of files.text) {
    if (file.endsWith('.html')) {
      const path = pathOfFile(file);
      pages.set(path, pageFacts(path, text));
    }
  }
  if (!pages.has('/')) {
    problems.push('there is no home page');
  }
  const titles = new Map<string, string>();
  const descriptions = new Map<string, string>();
  for (const page of pages.values()) {
    checkPage(page, files, problems);
    for (const [seen, value] of [
      [titles, page.title],
      [descriptions, page.description],
    ] as const) {
      if (value !== null) {
        const other = seen.get(value);
        if (other !== undefined) {
          problems.push(
            `${page.path} and ${other} share the same ${seen === titles ? 'title' : 'description'}`,
          );
        }
        seen.set(value, page.path);
      }
    }
  }
  checkLinks(pages, files, problems);
  checkListings([...pages.values()], files, problems);
  checkArticles([...pages.values()], files, problems);
  checkWords(files, problems);
  checkKeywords(pages, problems);
  return problems;
}

/**
 * What keeps sign-up from opening: the terms and the privacy policy have to
 * name the law that applies and a postal address before anybody accepts them or
 * pays, and only the owner can say what they are (site/config.ts `legal`).
 */
export function checkOpening(config: SiteConfig = SITE): string[] {
  if (!config.signupOpen) {
    return [];
  }
  return [
    ...(config.legal.state === null
      ? ['config: signupOpen is on, but legal.state is not set: the terms name no law']
      : []),
    ...(config.legal.postalAddress === null
      ? ['config: signupOpen is on, but legal.postalAddress is not set: the terms give no address']
      : []),
  ];
}

/**
 * Where the site's pricing differs from what the service enforces
 * (wrangler.hosted.jsonc): the published matrix (site/content/plans.ts
 * `PUBLISHED_PLANS`) held to PLAN_TIERS by the service's own comparison,
 * `planMatrixDifferences`, and the trial's staff seats, which the matrix's
 * shape does not carry, held to the trial tier's. Empty when they agree.
 */
export function checkPricing(tiers: TierConfig): string[] {
  const trialSeats = tiers[TRIAL_PLAN_TIER].trialSeats;
  return [
    ...planMatrixDifferences(PUBLISHED_PLANS, tiers),
    ...(TRIAL_STAFF_SEATS === trialSeats
      ? []
      : [
          `the trial: published ${String(TRIAL_STAFF_SEATS)} staff seats, PLAN_TIERS ${String(trialSeats)}`,
        ]),
  ].map((difference) => `pricing: ${difference}`);
}
