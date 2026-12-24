// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { absolute } from './paths.ts';
import type { ArticleBlock, InlineSpan, ListBlock } from '../../shared/article-body.ts';
import type { LinkResolver } from './links.ts';

// Blocks back to Markdown, for a page's markdown twin and llms-full.txt: the
// same blocks the HTML page is drawn from, so the two say the same thing.
// Links become absolute (a twin is read away from the site), and a link the
// site shows as plain text is plain text here too.

/** Characters Markdown would read as markup inside running text. */
const MARKUP = /[\\`*_[\]]/gu;

function escapeText(text: string): string {
  return text.replaceAll(MARKUP, (character) => `\\${character}`);
}

/** A site path or anchor as an absolute URL; an https address as it is. */
export function absoluteHref(href: string): string {
  return href.startsWith('/') ? absolute(href) : href;
}

export function spansMarkdown(spans: readonly InlineSpan[], resolve: LinkResolver): string {
  return spans
    .map((span) => {
      switch (span.kind) {
        case 'text': {
          return escapeText(span.text);
        }
        case 'code': {
          return `\`${span.text}\``;
        }
        case 'strong': {
          return `**${spansMarkdown(span.spans, resolve)}**`;
        }
        case 'em': {
          return `*${spansMarkdown(span.spans, resolve)}*`;
        }
        case 'link': {
          const words = spansMarkdown(span.spans, resolve);
          const href = resolve(span.href);
          if (href === null || href.startsWith('#')) {
            return words;
          }
          return `[${words}](${absoluteHref(href)})`;
        }
      }
    })
    .join('');
}

function listMarkdown(block: ListBlock, resolve: LinkResolver, indent: string): string {
  return block.items
    .map((item, index) => {
      const marker = block.kind === 'ordered' ? `${String(index + 1)}.` : '-';
      const line = `${indent}${marker} ${spansMarkdown(item.spans, resolve)}`;
      return item.sublist === null
        ? line
        : `${line}\n${listMarkdown(item.sublist, resolve, `${indent}   `)}`;
    })
    .join('\n');
}

const HEADING_MAX = 6;

/** Blocks as Markdown; `headingOffset` moves every heading down (a section's `#` under the page's own). */
export function blocksMarkdown(
  blocks: readonly ArticleBlock[],
  resolve: LinkResolver,
  headingOffset = 0,
): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case 'heading': {
          const level = Math.min(block.level + headingOffset, HEADING_MAX);
          return `${'#'.repeat(level)} ${spansMarkdown(block.spans, resolve)}`;
        }
        case 'paragraph': {
          return block.lines.map((line) => spansMarkdown(line, resolve)).join('\n');
        }
        case 'quote': {
          return block.lines.map((line) => `> ${spansMarkdown(line, resolve)}`).join('\n');
        }
        case 'code': {
          return `\`\`\`\n${block.text}\n\`\`\``;
        }
        case 'bullets':
        case 'ordered': {
          return listMarkdown(block, resolve, '');
        }
      }
    })
    .join('\n\n');
}

/** A table cell's text with its pipes escaped. */
function tableCell(value: string): string {
  return value.replaceAll('|', String.raw`\|`);
}

/** One row of a Markdown table. */
function tableLine(cells: readonly string[]): string {
  return `| ${cells.map((value) => tableCell(value)).join(' | ')} |`;
}

/** A Markdown table: a header row, then the rows; pipes in a cell are escaped. */
export function tableMarkdown(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const separator = header.map(() => '---');
  return [tableLine(header), tableLine(separator), ...rows.map((row) => tableLine(row))].join('\n');
}
