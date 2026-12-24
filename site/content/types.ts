// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { IconName } from '../../shared/icons.ts';

// The shapes the site's copy is written in (site/content/*.ts). Prose fields
// are Markdown in the subset the app's documents use (shared/article-body.ts,
// document mode): paragraphs, lists, **bold**, *italic*, `code`, and links to
// the site's own paths, which the build checks.

/** A question and an answer that stands alone: it is quoted out of context by search and by LLMs. */
export interface Faq {
  readonly question: string;
  /** Markdown. */
  readonly answer: string;
}

/** A titled part of a page. */
export interface ContentSection {
  readonly heading: string;
  /** Markdown. */
  readonly body: string;
}

/** A screenshot the site shows, by its name in the screens manifest (site/content/screens.ts). */
export type ScreenName =
  | 'dashboard'
  | 'rack'
  | 'ports'
  | 'cable-run'
  | 'floor-plan'
  | 'topology'
  | 'topology-wiring'
  | 'labels'
  | 'report'
  | 'checklist'
  | 'portal'
  | 'api-reference'
  | 'security'
  | 'offline'
  | 'phone-property'
  | 'phone-rack'
  | 'phone-cable-run';

export interface Feature {
  /** The page's segment under /features/. */
  readonly slug: string;
  /** The area's short name: the h1, the nav, the card. */
  readonly name: string;
  /** The <title>, before the brand. */
  readonly title: string;
  /** The meta description. */
  readonly description: string;
  /** The opening sentence: what this area of Cablefolio is, quotable on its own. */
  readonly lead: string;
  /** One line for the cards on the home page and the features index. */
  readonly summary: string;
  readonly icon: IconName;
  readonly screen: ScreenName;
  /** What a person can do here, as short bullet points under the lead. */
  readonly highlights: readonly string[];
  readonly sections: readonly ContentSection[];
  readonly faq: readonly Faq[];
  /** Help center articles that go deeper, by slug. */
  readonly articles: readonly string[];
  /** Other feature pages to read next, by slug. */
  readonly related: readonly string[];
}

export interface Solution {
  readonly slug: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly lead: string;
  readonly summary: string;
  readonly icon: IconName;
  readonly screen: ScreenName;
  /** What goes wrong without a system like this, in the reader's words. */
  readonly problems: readonly string[];
  readonly sections: readonly ContentSection[];
  /** The feature pages that matter most to this reader, by slug. */
  readonly features: readonly string[];
  readonly faq: readonly Faq[];
}

/** One row of a comparison table: a topic, and how each approach handles it, in plain facts. */
export interface ComparisonRow {
  readonly topic: string;
  readonly cablefolio: string;
  readonly other: string;
}

export interface Comparison {
  readonly slug: string;
  /** "Spreadsheets and Visio": what Cablefolio is compared with. */
  readonly other: string;
  readonly title: string;
  readonly description: string;
  readonly lead: string;
  readonly summary: string;
  readonly rows: readonly ComparisonRow[];
  readonly sections: readonly ContentSection[];
  readonly faq: readonly Faq[];
  /**
   * What public pages say about the other product, each with the page and the
   * day it was read, so a reader can check it and see how old it is.
   */
  readonly facts: readonly DatedFact[];
  /** Further reading about the other product: its own site and documentation. */
  readonly sources: readonly Source[];
}

export interface Source {
  readonly name: string;
  readonly url: string;
}

export interface DatedFact {
  readonly text: string;
  readonly source: Source;
  /** The day the source was read, YYYY-MM-DD. */
  readonly read: string;
}
