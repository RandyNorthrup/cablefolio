// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { LinkResolver } from './links.ts';
import type { ReactNode } from 'react';

// The public website's page model. Every page the build
// writes is one of these: its address and words for search engines and
// crawlers, the React body drawn into the shared layout, its markdown twin,
// and its structured data. The sitemap, llms.txt, the OG cards, the feeds
// and the checks are all generated from the same list, so a page cannot be
// written without being listed, described, and linked.

/** Where a page sits in llms.txt and the footer: one heading per group. */
export type PageGroup = 'Product' | 'Solutions' | 'Compare' | 'Help center' | 'Company' | 'Legal';

/** One step of a breadcrumb trail; Home and the page itself are added by the layout. */
export interface Crumb {
  readonly name: string;
  readonly path: string;
}

/** A JSON-LD node; each page carries a list, written as one `@graph`. */
export type JsonLd = Readonly<Record<string, unknown>>;

export interface PageMeta {
  /** The page's address: `/`, or `/section/page/` with the trailing slash. The 404 page is `/404.html`. */
  readonly path: string;
  /** The `<title>`: unique, and the brand after the page's own words. */
  readonly title: string;
  /** The page's own name: the h1, the OG card's title, the llms.txt link text. */
  readonly name: string;
  /** The meta description: one or two sentences that stand alone. */
  readonly description: string;
  readonly group: PageGroup;
  /** Shown above the OG card's title: "Feature", "Help center", … */
  readonly kicker: string;
  /** The parents between Home and this page. */
  readonly crumbs: readonly Crumb[];
  /** Repository files the page is written from; the newest commit among them is its sitemap lastmod. */
  readonly sources: readonly string[];
  /** false for the 404 page alone: no sitemap entry, no twin, `noindex`. */
  readonly indexable: boolean;
  /** Structured data beyond what every page carries (Organization, WebSite, BreadcrumbList). */
  readonly jsonLd: readonly JsonLd[];
  /** The page carries a form, so the Turnstile script and its key placeholder go in its head. */
  readonly form?: boolean;
}

/** A page once every link on the site can be resolved: its body and its twin. */
export interface Page extends PageMeta {
  /** The page's main content, drawn inside the layout's <main>. */
  readonly body: ReactNode;
  /** The page as markdown, its links absolute: the twin and its share of llms-full.txt. */
  readonly markdown: string;
}

/**
 * A page as its builder makes it. Its body and its twin are drawn only once
 * every page exists, because a link can only be checked against the whole
 * site (site/src/links.ts).
 */
export interface PageDraft extends PageMeta {
  readonly body: (resolve: LinkResolver) => ReactNode;
  readonly markdown: (resolve: LinkResolver) => string;
}

/** A file the build writes besides the pages: the twins, sitemap, robots, llms, feeds, … */
export interface SiteFile {
  /** Path under dist/, no leading slash. */
  readonly path: string;
  readonly body: string;
}
