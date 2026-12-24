// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { documentOutline, guideSlug, type MarkdownDocument } from '../../shared/documents.ts';
import { baseLocaleOf, DEFAULT_LOCALE, type SupportedLocale } from '../../shared/i18n/core.ts';

// The user guide: every page of docs/guide/, converted at build time
// (scripts/vite-markdown.ts) and bundled with the help pages, so the guide
// reads the same with no signal. Pages are ordered by their file names' number
// and addressed by the rest of the name: 03-ports-and-links.md is
// /help/ports-and-links. A page about the paid service's plans is null in a
// build for a deployment that has none (scripts/plan-passages.ts).

export interface GuideSection {
  /** The heading's anchor, the same one the renderer gives it. */
  readonly slug: string;
  readonly title: string;
}

export interface GuidePage {
  readonly slug: string;
  readonly title: string;
  /** The page's opening paragraph, as plain text: what the index says about it. */
  readonly summary: string;
  /** Its `##` sections, in order, for "On this page" and the guide's filter. */
  readonly sections: readonly GuideSection[];
  readonly document: MarkdownDocument;
}

const FILES = import.meta.glob<MarkdownDocument | null>('../../docs/guide/*.md', {
  query: '?document',
  import: 'default',
  eager: true,
});

// Per-locale guide overrides under docs/locales/<locale>/guide/<file>.md.
// Any file absent for a locale falls back to its English page automatically.
const LOCALIZED_FILES = import.meta.glob<MarkdownDocument>('../../docs/locales/*/guide/*.md', {
  query: '?document',
  import: 'default',
  eager: true,
});

function pageOf(path: string, document: MarkdownDocument): GuidePage {
  return { slug: guideSlug(path), title: document.title, ...documentOutline(document), document };
}

/** Every guide page for `locale`, falling back page-by-page to English. */
export function guideForLocale(locale: SupportedLocale = DEFAULT_LOCALE): readonly GuidePage[] {
  const base = baseLocaleOf(locale);
  return Object.entries(FILES)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .flatMap(([filePath, fallback]) => {
      if (fallback === null) {
        return [];
      }
      const name = filePath.split('/').at(-1) ?? '';
      const localized = LOCALIZED_FILES[`../../docs/locales/${base}/guide/${name}`];
      return [pageOf(filePath, localized ?? fallback)];
    });
}

/** Every guide page in the default English locale, in the guide's order. */
export const GUIDE: readonly GuidePage[] = guideForLocale(DEFAULT_LOCALE);

/** Pages and sections whose words contain every word of `query`; every page when it is blank. */
export function searchGuide(
  query: string,
  pages: readonly GuidePage[] = GUIDE,
): readonly GuidePage[] {
  const words = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== '');
  if (words.length === 0) {
    return pages;
  }
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  return pages.flatMap((page) => {
    const sections = page.sections.filter((section) => matches(`${page.title} ${section.title}`));
    if (sections.length > 0) {
      return [{ ...page, sections }];
    }
    return matches(`${page.title} ${page.summary}`) ? [{ ...page, sections: [] }] : [];
  });
}
