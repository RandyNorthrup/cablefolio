// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { renderToStaticMarkup } from 'react-dom/server';
import { SITE, type SiteConfig } from '../config.ts';
import { ISO_DATE_LENGTH } from '../constants.ts';
import { DEFINITION } from '../content/pages.ts';
import { primaryCta, signInHref, waitlistOpen } from './cta.ts';
import {
  atomFeed,
  type FeedEntry,
  humansTxt,
  indexable,
  llmsFullTxt,
  llmsTxt,
  robotsTxt,
  rssFeed,
  searchIndex,
  securityTxt,
  sitemapXml,
} from './files.ts';
import { loadArticles } from './kb.ts';
import { linkResolver } from './links.ts';
import {
  aboutPage,
  CHANGELOG_FILE,
  changelogPage,
  legalPages,
  notFoundPage,
  readReleases,
  securityPage,
} from './pages/company.tsx';
import { formPages } from './pages/forms.tsx';
import { helpPages } from './pages/help.tsx';
import { homePage } from './pages/home.tsx';
import { pricingPage } from './pages/pricing.tsx';
import { comparePages, featurePages, solutionPages } from './pages/product.tsx';
import { htmlFile, isPagePath, NOT_FOUND_PATH, SITE_FILES, twinPath } from './paths.ts';
import { Blocks } from './render/blocks.tsx';
import { renderDocument } from './render/layout.tsx';
import { breadcrumbList, organization, webPage, website } from './seo.ts';
import type { BuildContext } from './context.ts';
import type { JsonLd, Page, PageDraft, SiteFile } from './model.ts';
import type { HeadAssets } from './render/head.ts';
import type { ScreenCatalog } from './render/parts.tsx';

// The whole public website as data: every page, drawn into the layout, and
// every file beside them. site/scripts/build.ts loads this module through
// Vite (it is TSX), hands it the repository and the client build's asset
// names, and writes what comes back into site/dist; the OG cards are drawn
// there from the same page list.

export interface SiteInputs {
  /** A repository file's text, by its repository-relative path. */
  readonly read: (file: string) => string;
  /** The names of the files in a repository directory. */
  readonly list: (dir: string) => readonly string[];
  /** The newest commit date (YYYY-MM-DD) among some repository files. */
  readonly lastmod: (sources: readonly string[]) => string;
  readonly screens: ScreenCatalog;
  readonly assets: HeadAssets;
  readonly now: Date;
  /** The site's configuration; tests pass another to see both launch states. */
  readonly config?: SiteConfig;
}

export interface BuiltSite {
  readonly pages: readonly Page[];
  /** Pages as HTML, twins, and the machine-readable files, by their path under dist/. */
  readonly files: readonly SiteFile[];
}

const FILE_PATHS: ReadonlySet<string> = new Set(Object.values(SITE_FILES));

/** A site path as its place under dist/. */
function distPath(path: string): string {
  return path.slice(1);
}

function drafts(context: BuildContext): PageDraft[] {
  return [
    homePage(context),
    ...featurePages(context),
    ...solutionPages(context),
    ...comparePages(context),
    pricingPage(context),
    ...formPages(context),
    aboutPage(context),
    securityPage(context),
    changelogPage(context),
    ...helpPages(context),
    ...legalPages(context),
    notFoundPage(),
  ];
}

/** Every page with its body and twin drawn, once every link can be checked against the whole site. */
export function finishPages(list: readonly PageDraft[]): Page[] {
  const paths = new Set<string>();
  for (const draft of list) {
    if (draft.path !== NOT_FOUND_PATH && !isPagePath(draft.path)) {
      throw new Error(
        `"${draft.path}" is not a page address: lower-case words and a trailing slash`,
      );
    }
    if (paths.has(draft.path)) {
      throw new Error(`Two pages share the address ${draft.path}`);
    }
    paths.add(draft.path);
  }
  const resolve = linkResolver(paths, FILE_PATHS);
  return list.map((draft) => ({
    ...draft,
    body: draft.body(resolve),
    markdown: draft.markdown(resolve),
  }));
}

/** The JSON-LD graph a page carries: the organization, the website, the page, its trail, and its own nodes. */
export function pageGraph(page: Page, lastmod: string): JsonLd[] {
  return [
    organization(),
    website(DEFINITION),
    webPage(page, lastmod),
    ...(page.path === '/' ? [] : [breadcrumbList(page.path, page.name, page.crumbs)]),
    ...page.jsonLd,
  ];
}

export function buildSite(inputs: SiteInputs): BuiltSite {
  const config = inputs.config ?? SITE;
  const cta = primaryCta(config);
  const context: BuildContext = {
    read: inputs.read,
    lastmod: inputs.lastmod,
    screens: inputs.screens,
    cta,
    articles: loadArticles(inputs.read, inputs.list),
    waitlist: waitlistOpen(config),
    now: inputs.now,
  };
  const pages = finishPages(drafts(context));
  const chrome = { cta, signIn: signInHref(config) };
  const lastmodOf = (page: Page) => inputs.lastmod(page.sources);
  const files: SiteFile[] = [];
  for (const page of pages) {
    files.push({
      path: htmlFile(page.path),
      body: renderDocument(page, pageGraph(page, lastmodOf(page)), inputs.assets, chrome),
    });
    if (page.indexable) {
      files.push({ path: twinPath(page.path).slice(1), body: page.markdown });
    }
  }
  const releases = readReleases(inputs.read(CHANGELOG_FILE));
  const resolve = linkResolver(new Set(pages.map((page) => page.path)), FILE_PATHS);
  const entries: FeedEntry[] = releases.map((release) => ({
    version: release.version,
    date: release.date,
    anchor: release.anchor,
    html: renderToStaticMarkup(
      <Blocks blocks={release.blocks} resolve={resolve} anchorPrefix={`${release.anchor}-`} />,
    ),
  }));
  const newest =
    indexable(pages)
      .map((page) => lastmodOf(page))
      .toSorted()
      .at(-1) ?? inputs.now.toISOString().slice(0, ISO_DATE_LENGTH);
  files.push(
    { path: distPath(SITE_FILES.sitemap), body: sitemapXml(pages, lastmodOf) },
    { path: distPath(SITE_FILES.robots), body: robotsTxt() },
    { path: distPath(SITE_FILES.llms), body: llmsTxt(pages) },
    { path: distPath(SITE_FILES.llmsFull), body: llmsFullTxt(pages) },
    { path: distPath(SITE_FILES.securityTxt), body: securityTxt(inputs.now) },
    { path: distPath(SITE_FILES.humans), body: humansTxt(newest) },
    { path: distPath(SITE_FILES.rss), body: rssFeed(entries) },
    { path: distPath(SITE_FILES.atom), body: atomFeed(entries) },
    { path: distPath(SITE_FILES.searchIndex), body: `${JSON.stringify(searchIndex(pages))}\n` },
  );
  return { pages, files };
}
