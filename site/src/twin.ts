// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { copyBlocks } from './copy.ts';
import { absoluteHref, blocksMarkdown } from './markdown.ts';
import type { ContentSection, Faq } from '../content/types.ts';
import type { LinkResolver } from './links.ts';

// Helpers for writing a page's markdown twin (/features/racks.md) from the
// same content the HTML page is drawn from.

/** Parts joined by blank lines, the empty ones dropped, with one final newline. */
export function twin(parts: readonly (string | null | false)[]): string {
  return `${parts.filter((part): part is string => typeof part === 'string' && part !== '').join('\n\n')}\n`;
}

/** The heading levels a twin writes: a page's sections, and a question under them. */
const SECTION_LEVEL = 2;
const QUESTION_LEVEL = 3;

export function heading(level: number, text: string): string {
  return `${'#'.repeat(level)} ${text}`;
}

/** Markdown copy, its links resolved and absolute; headings moved down by `offset`. */
export function copyMarkdown(markdown: string, resolve: LinkResolver, offset = 0): string {
  return blocksMarkdown(copyBlocks(markdown), resolve, offset);
}

export function sectionsMarkdown(
  sections: readonly ContentSection[],
  resolve: LinkResolver,
): string {
  return sections
    .map(
      (section) =>
        `${heading(SECTION_LEVEL, section.heading)}\n\n${copyMarkdown(section.body, resolve, 1)}`,
    )
    .join('\n\n');
}

export function faqMarkdown(
  faqs: readonly Faq[],
  resolve: LinkResolver,
  title = 'Questions and answers',
): string {
  if (faqs.length === 0) {
    return '';
  }
  return [
    heading(SECTION_LEVEL, title),
    ...faqs.map(
      (faq) =>
        `${heading(QUESTION_LEVEL, faq.question)}\n\n${copyMarkdown(faq.answer, resolve, 2)}`,
    ),
  ].join('\n\n');
}

export interface TwinLink {
  readonly label: string;
  readonly href: string;
  readonly text?: string;
}

/** A bullet list of links, each with an optional description. */
export function linkList(links: readonly TwinLink[]): string {
  return links
    .map((entry) => {
      const line = `- [${entry.label}](${absoluteHref(entry.href)})`;
      return entry.text === undefined ? line : `${line}: ${entry.text}`;
    })
    .join('\n');
}

export function bullets(items: readonly string[]): string {
  return items.map((item) => `- ${item}`).join('\n');
}
