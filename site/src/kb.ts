// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { GUIDE_DIR, HELP_DIR, KB_CATEGORIES, type KbCategory } from '../content/kb.ts';
import { readDocument, type SiteDocument } from './documents.ts';

// The help center's articles: every Markdown file of the in-app guide and of
// the help-only folder (site/content/kb.ts), each placed in exactly one
// category. Anything that does not add up — a file in no category, a
// category naming an article with no file, two files with one address —
// throws, so the build stops instead of publishing a help center with a hole
// in it.

export interface KbArticle extends SiteDocument {
  readonly category: KbCategory;
  /** `/help/<slug>/`. */
  readonly path: string;
}

export function articlePath(slug: string): string {
  return `/help/${slug}/`;
}

export function categoryPath(category: KbCategory): string {
  return `/help/topics/${category.slug}/`;
}

/** Every article, in category order and each category's reading order. */
export function loadArticles(
  read: (file: string) => string,
  list: (dir: string) => readonly string[],
): KbArticle[] {
  const documents = new Map<string, SiteDocument>();
  for (const dir of [GUIDE_DIR, HELP_DIR]) {
    for (const name of list(dir)
      .filter((entry) => entry.endsWith('.md'))
      .toSorted()) {
      const file = `${dir}/${name}`;
      const document = readDocument(file, read(file));
      const clash = documents.get(document.slug);
      if (clash !== undefined) {
        throw new Error(`${file} and ${clash.file} would both be /help/${document.slug}/`);
      }
      documents.set(document.slug, document);
    }
  }
  const placed = new Set<string>();
  const articles: KbArticle[] = [];
  for (const category of KB_CATEGORIES) {
    for (const slug of category.articles) {
      const document = documents.get(slug);
      if (document === undefined) {
        throw new Error(`The help category "${category.name}" names "${slug}", which has no file`);
      }
      if (placed.has(slug)) {
        throw new Error(`The help article "${slug}" is in more than one category`);
      }
      placed.add(slug);
      articles.push({ ...document, category, path: articlePath(slug) });
    }
  }
  const unplaced = [...documents.keys()].filter((slug) => !placed.has(slug));
  if (unplaced.length > 0) {
    throw new Error(`Help articles in no category (site/content/kb.ts): ${unplaced.join(', ')}`);
  }
  return articles;
}
