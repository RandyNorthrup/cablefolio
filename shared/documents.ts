// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ArticleBlock,
  headingSlug,
  parseArticle,
  spansText,
  parseInline,
} from './article-body.ts';

// The app's own documents — the user guide, the accessibility statement, the
// privacy notice, and the changelog on the About page — are Markdown files in
// the repository, converted to blocks when the app is built
// (scripts/vite-markdown.ts) and drawn by the same renderer as an article
// (src/components/ArticleBody.tsx). Nothing is fetched or parsed at run time,
// so they read the same with no signal, and a document's facts can name a
// tunable by its constant (`{{RECYCLE_BIN_RETENTION_DAYS}}`) rather than copy
// its value, so the page and the code cannot drift apart: a name that is not a
// constant fails the build.

/** A document: its title (the one `#` heading it opens with) and the rest as blocks. */
export interface MarkdownDocument {
  readonly title: string;
  readonly blocks: readonly ArticleBlock[];
}

/** One release of the changelog: its version, its date, and what it says. */
export interface ChangelogRelease {
  readonly version: string;
  readonly date: string;
  readonly blocks: readonly ArticleBlock[];
}

/** `{{NAME}}`, a constant's name in capitals, digits, and underscores. */
const PLACEHOLDER = /\{\{(?<name>[A-Z][A-Z0-9_]*)\}\}/gu;
/** The opening `# Title` line of a document. */
const TITLE = /^#\s+(?<title>.+)$/u;
/** A release heading: `## [3.1.0] - 2026-09-17`. */
const RELEASE = /^##\s+\[(?<version>\d+\.\d+\.\d+)\]\s+-\s+(?<date>\d{4}-\d{2}-\d{2})\s*$/u;
/** Any second-level heading, which ends the release above it. */
const SECTION = /^##\s/u;

/**
 * Replace every `{{NAME}}` with the named value. A name with no value, or one
 * whose value is not a number or a string, throws: a document must never say
 * something the code does not.
 */
export function fillPlaceholders(
  source: string,
  values: Readonly<Record<string, unknown>>,
): string {
  return source.replaceAll(PLACEHOLDER, (_match, name: string) => {
    const value = values[name];
    if (typeof value === 'number' || typeof value === 'string') {
      return String(value);
    }
    throw new Error(`{{${name}}} names no exported number or string in shared/constants.ts`);
  });
}

/** A document's title and blocks. The first line must be its `# Title`; anything else throws. */
export function documentFromMarkdown(source: string): MarkdownDocument {
  const lines = source.replaceAll(/\r\n?/gu, '\n').split('\n');
  const title = TITLE.exec(lines[0] ?? '')?.groups?.['title'];
  if (title === undefined) {
    throw new Error('A document must open with its "# Title" line');
  }
  return {
    title: spansText(parseInline(title.trim())),
    blocks: parseArticle(lines.slice(1).join('\n'), { document: true }),
  };
}

/**
 * The latest `count` released versions of a Keep a Changelog file, newest
 * first. [Unreleased] is left out: the About page says what is running, and
 * what is not released yet is not.
 */
export function releasesFromChangelog(source: string, count: number): ChangelogRelease[] {
  const lines = source.replaceAll(/\r\n?/gu, '\n').split('\n');
  const releases: ChangelogRelease[] = [];
  let index = 0;
  while (index < lines.length && releases.length < count) {
    const heading = RELEASE.exec(lines[index] ?? '');
    index += 1;
    if (heading === null) {
      continue;
    }
    const body: string[] = [];
    while (index < lines.length && !SECTION.test(lines[index] ?? '')) {
      body.push(lines[index] ?? '');
      index += 1;
    }
    releases.push({
      version: heading.groups?.['version'] ?? '',
      date: heading.groups?.['date'] ?? '',
      blocks: parseArticle(body.join('\n'), { document: true }),
    });
  }
  return releases;
}

/** The guide page a file is, from its name: `03-ports-and-links.md` → `ports-and-links`. */
export function guideSlug(path: string): string {
  const name = path.split('/').at(-1) ?? '';
  return name.replace(/\.md$/u, '').replace(/^\d+-/u, '');
}

/** One `##` section of a document: the anchor its heading gets, and its words. */
export interface DocumentSection {
  readonly slug: string;
  readonly title: string;
}

/** The heading level a document divides into. */
const SECTION_LEVEL = 2;

/**
 * What a document's index entry says about it: its opening paragraph as
 * plain text, and its `##` sections in order (for "On this page"). The in-app
 * guide (src/docs/guide.ts) and the public website's help center
 * (site/src/documents.ts) both read a page this way.
 */
export function documentOutline(document: MarkdownDocument): {
  readonly summary: string;
  readonly sections: readonly DocumentSection[];
} {
  const opening = document.blocks.find((block) => block.kind === 'paragraph');
  return {
    summary:
      opening?.kind === 'paragraph' ? opening.lines.map((line) => spansText(line)).join(' ') : '',
    sections: document.blocks.flatMap((block) =>
      block.kind === 'heading' && block.level === SECTION_LEVEL
        ? [{ slug: headingSlug(block.spans), title: spansText(block.spans) }]
        : [],
    ),
  };
}
