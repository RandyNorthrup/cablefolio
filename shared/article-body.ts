// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ARTICLE_EXCERPT_MAX_LENGTH } from './constants.ts';

// An article's body is stored as portable Markdown text, never HTML, so the
// stored value is inert: nothing a person types can become markup on its own.
// This module turns that text into a small, closed set of blocks and inline
// spans; the SPA renders them as React elements (so escaping is the platform's
// job) and the PDF builder renders them to HTML through an injected `escape`
// (worker/report/escape.ts), exactly as the report escapes every other value.
// The subset is deliberately small — headings, paragraphs, lists (one level of
// nesting, items that wrap onto following lines), block quotes, fenced code,
// and inline bold/italic/code — with no images or raw HTML, which is what keeps
// it safe without a sanitizer dependency.
//
// The app's own documents — the user guide, the trust pages, and the changelog
// on the About page — are read by the same parser in `document` mode, converted
// at build time (scripts/vite-markdown.ts). Document mode adds what a page of
// ours needs and a person's article must not have: links, limited to this app's
// own paths, in-page anchors, and https addresses (anything else stays text),
// and wrapped lines joined into one flowing line rather than kept as line
// breaks. An article never gets a link, so nothing typed into one can point a
// reader anywhere.

const HEADING_MAX_LEVEL = 3;

export interface TextSpan {
  readonly kind: 'text';
  readonly text: string;
}
export interface CodeSpan {
  readonly kind: 'code';
  readonly text: string;
}
export interface StrongSpan {
  readonly kind: 'strong';
  readonly spans: readonly InlineSpan[];
}
export interface EmSpan {
  readonly kind: 'em';
  readonly spans: readonly InlineSpan[];
}
/** A link, in document mode only, to an address `safeHref` let through. */
export interface LinkSpan {
  readonly kind: 'link';
  readonly href: string;
  readonly spans: readonly InlineSpan[];
}
export type InlineSpan = TextSpan | CodeSpan | StrongSpan | EmSpan | LinkSpan;

export interface HeadingBlock {
  readonly kind: 'heading';
  /** 1, 2, or 3. */
  readonly level: number;
  readonly spans: readonly InlineSpan[];
}
export interface ParagraphBlock {
  readonly kind: 'paragraph';
  /**
   * One entry per wrapped line, so a soft line break inside a paragraph is
   * kept; a document's paragraph is one line, its wrapping joined.
   */
  readonly lines: readonly (readonly InlineSpan[])[];
}
export interface ListItem {
  readonly spans: readonly InlineSpan[];
  /** A list indented under this item, or null. */
  readonly sublist: ListBlock | null;
}
export interface ListBlock {
  readonly kind: 'bullets' | 'ordered';
  readonly items: readonly ListItem[];
}
export interface QuoteBlock {
  readonly kind: 'quote';
  readonly lines: readonly (readonly InlineSpan[])[];
}
export interface CodeBlock {
  readonly kind: 'code';
  readonly text: string;
}
export type ArticleBlock = HeadingBlock | ParagraphBlock | ListBlock | QuoteBlock | CodeBlock;

/** How a body is read: a person's article, or one of the app's own documents. */
export interface ParseOptions {
  readonly document?: boolean;
}

const HEADING = /^(#{1,3})\s+(.*)$/u;
const QUOTE = /^>\s?/u;
const BULLET = /^[-*]\s+/u;
const ORDERED = /^\d+\.\s+/u;
/** A list marker after some indentation: an item of a nested list. */
const NESTED = /^\s+(?:[-*]|\d+\.)\s+/u;
const NESTED_ORDERED = /^\s+\d+\.\s+/u;
/** A fenced code block opens and closes with three backticks. */
const FENCE = '```';
/** `[text](href)`: the text may hold inline markup; the address has no spaces. */
const LINK = /^\[(?<text>[^\]]+)\]\((?<href>[^\s)]+)\)/u;
/** `<https://…>`, an address written to be shown as itself. */
const AUTOLINK = /^<(?<href>https:\/\/[^\s>]+)>/u;
/** What a backslash may stand in front of to be taken literally. */
const ESCAPABLE = /^[\\`*_{}[\]()#+\-.!<>|~]$/u;
/** The character that escapes the one after it. */
const BACKSLASH = '\\';
/** A character that is part of a word, which an underscore inside does not end. */
const WORD = /^[\p{L}\p{N}]$/u;

/**
 * Where an `_emphasis_` that opens at `start` closes, or null: the opening
 * underscore must not follow a word character nor precede a space, and the
 * closing one must not follow a space nor precede a word character.
 */
function underscoreEnd(source: string, start: number): number | null {
  if (WORD.test(source[start - 1] ?? '') || /^\s?$/u.test(source[start + 1] ?? '')) {
    return null;
  }
  for (let end = start + 2; end < source.length; end += 1) {
    if (
      source[end] === '_' &&
      !/^\s$/u.test(source[end - 1] ?? '') &&
      !WORD.test(source[end + 1] ?? '')
    ) {
      return end;
    }
  }
  return null;
}

/** This app's own paths (never `//host`), in-page anchors, and https addresses. */
const SAFE_HREF = /^(?:\/(?!\/)[^\s]*|#[\w-]+|https:\/\/[^\s]+)$/u;

/** Whether `href` is an address a document may link to; anything else stays text. */
export function safeHref(href: string): boolean {
  return SAFE_HREF.test(href);
}

/** Whether a line opens a block of its own, so a paragraph or a list item stops before it. */
function opensBlock(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    HEADING.test(line) ||
    QUOTE.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line) ||
    trimmed.startsWith(FENCE)
  );
}

function text(value: string): TextSpan {
  return { kind: 'text', text: value };
}

/** A link at the start of `rest`, in document mode, and how many characters it took. */
function linkAt(rest: string): { readonly span: LinkSpan; readonly length: number } | null {
  const link = LINK.exec(rest);
  const linkHref = link?.groups?.['href'];
  const linkText = link?.groups?.['text'];
  if (link !== null && linkHref !== undefined && linkText !== undefined && safeHref(linkHref)) {
    return {
      span: { kind: 'link', href: linkHref, spans: parseInline(linkText) },
      length: link[0].length,
    };
  }
  const auto = AUTOLINK.exec(rest);
  const autoHref = auto?.groups?.['href'];
  if (auto !== null && autoHref !== undefined) {
    return {
      span: { kind: 'link', href: autoHref, spans: [text(autoHref)] },
      length: auto[0].length,
    };
  }
  return null;
}

/**
 * Inline bold (`**…**`), italic (`*…*`), and code (`` `…` ``), left to right,
 * and in document mode links. A delimiter with no partner is plain text, so a
 * stray `*` reads as itself.
 */
export function parseInline(source: string, options: ParseOptions = {}): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let buffer = '';
  let index = 0;
  const flush = () => {
    if (buffer !== '') {
      spans.push(text(buffer));
      buffer = '';
    }
  };
  while (index < source.length) {
    const character = source[index] ?? '';
    if (character === '`') {
      const end = source.indexOf('`', index + 1);
      if (end > index) {
        flush();
        spans.push({ kind: 'code', text: source.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    } else if (character === '*' && source[index + 1] === '*') {
      const end = source.indexOf('**', index + 2);
      if (end > index + 1) {
        flush();
        spans.push({
          kind: 'strong',
          spans: parseInline(source.slice(index + 2, end), options),
        });
        index = end + 2;
        continue;
      }
    } else if (character === '*') {
      const end = source.indexOf('*', index + 1);
      if (end > index) {
        flush();
        spans.push({ kind: 'em', spans: parseInline(source.slice(index + 1, end), options) });
        index = end + 1;
        continue;
      }
    } else if ((character === '[' || character === '<') && options.document === true) {
      const found = linkAt(source.slice(index));
      if (found !== null) {
        flush();
        spans.push(found.span);
        index += found.length;
        continue;
      }
    } else if (character === BACKSLASH && options.document === true) {
      // A backslash before punctuation is the punctuation itself, the way the
      // repository's formatter writes a literal `*` or `_` in our documents.
      const next = source[index + 1] ?? '';
      if (ESCAPABLE.test(next)) {
        buffer += next;
        index += 2;
        continue;
      }
    } else if (character === '_' && options.document === true) {
      // `_word_` is italic, as the formatter writes it; an underscore inside a
      // word (`share_viewed`) is not, so it must start and end on a boundary.
      const end = underscoreEnd(source, index);
      if (end !== null) {
        flush();
        spans.push({ kind: 'em', spans: parseInline(source.slice(index + 1, end), options) });
        index = end + 1;
        continue;
      }
    }
    buffer += character;
    index += 1;
  }
  flush();
  return spans;
}

/** A run of lines as the block's lines: each its own in an article, joined into one in a document. */
function lineSpans(raw: readonly string[], options: ParseOptions): InlineSpan[][] {
  if (options.document === true) {
    return [parseInline(raw.map((line) => line.trim()).join(' '), options)];
  }
  return raw.map((line) => parseInline(line, options));
}

/** Whether a line carries on the list item above it: not blank, and not a block of its own. */
function continuesItem(line: string): boolean {
  return line.trim() !== '' && (NESTED.test(line) || !opensBlock(line));
}

/**
 * Read one list from `from`: each item is its marker line, the lines that
 * wrap onto it, and any items indented under it, which become its sublist.
 * A blank line between two items of the same kind does not end the list, so
 * a numbered list spaced out for reading keeps counting.
 */
function readList(
  lines: readonly string[],
  from: number,
  kind: ListBlock['kind'],
  options: ParseOptions,
): { readonly block: ListBlock; readonly next: number } {
  const marker = kind === 'bullets' ? BULLET : ORDERED;
  const items: ListItem[] = [];
  let index = from;
  while (index < lines.length && marker.test(lines[index] ?? '')) {
    const own: string[] = [(lines[index] ?? '').replace(marker, '')];
    const nested: string[][] = [];
    let nestedKind: ListBlock['kind'] = 'bullets';
    index += 1;
    while (index < lines.length && continuesItem(lines[index] ?? '')) {
      const line = lines[index] ?? '';
      if (NESTED.test(line)) {
        if (nested.length === 0 && NESTED_ORDERED.test(line)) {
          nestedKind = 'ordered';
        }
        nested.push([line.replace(NESTED, '')]);
      } else {
        (nested.at(-1) ?? own).push(line.trim());
      }
      index += 1;
    }
    items.push({
      spans: parseInline(own.join(' '), options),
      sublist:
        nested.length === 0
          ? null
          : {
              kind: nestedKind,
              items: nested.map((item) => ({
                spans: parseInline(item.join(' '), options),
                sublist: null,
              })),
            },
    });
    if ((lines[index] ?? '').trim() === '' && marker.test(lines[index + 1] ?? '')) {
      index += 1;
    }
  }
  return { block: { kind, items }, next: index };
}

/** The body's blocks, in order. Blank lines separate blocks and are dropped. */
export function parseArticle(markdown: string, options: ParseOptions = {}): ArticleBlock[] {
  const lines = markdown.replaceAll(/\r\n?/gu, '\n').split('\n');
  const blocks: ArticleBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    if (line.trimStart().startsWith(FENCE)) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trimStart().startsWith(FENCE)) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      // Step past the closing fence when there is one.
      index += index < lines.length ? 1 : 0;
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: Math.min((heading[1] ?? '').length, HEADING_MAX_LEVEL),
        spans: parseInline((heading[2] ?? '').trim(), options),
      });
      index += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index] ?? '')) {
        quoted.push((lines[index] ?? '').replace(QUOTE, ''));
        index += 1;
      }
      blocks.push({ kind: 'quote', lines: lineSpans(quoted, options) });
      continue;
    }
    if (BULLET.test(line) || ORDERED.test(line)) {
      const { block, next } = readList(
        lines,
        index,
        BULLET.test(line) ? 'bullets' : 'ordered',
        options,
      );
      blocks.push(block);
      index = next;
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      (lines[index] ?? '').trim() !== '' &&
      !opensBlock(lines[index] ?? '')
    ) {
      paragraph.push(lines[index] ?? '');
      index += 1;
    }
    blocks.push({ kind: 'paragraph', lines: lineSpans(paragraph, options) });
  }
  return blocks;
}

/** The text of some spans, markup removed. */
export function spansText(spans: readonly InlineSpan[]): string {
  return spans
    .map((span) =>
      span.kind === 'text' || span.kind === 'code' ? span.text : spansText(span.spans),
    )
    .join('');
}

/**
 * A heading's anchor: its text lowercased, every run of anything but a–z and
 * 0–9 made one `-`, with none at either end ("Ports & links" → `ports-links`).
 * The guide's links name sections by this, and the renderer gives each
 * heading this id, so the two cannot disagree.
 */
export function headingSlug(spans: readonly InlineSpan[]): string {
  return spansText(spans)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');
}

function itemsText(items: readonly ListItem[]): string {
  return items
    .map((item) =>
      item.sublist === null
        ? spansText(item.spans)
        : `${spansText(item.spans)} ${itemsText(item.sublist.items)}`,
    )
    .join(' ');
}

/** One block as plain text, markup removed. */
export function blockText(block: ArticleBlock): string {
  switch (block.kind) {
    case 'heading': {
      return spansText(block.spans);
    }
    case 'code': {
      return block.text;
    }
    case 'paragraph':
    case 'quote': {
      return block.lines.map((line) => spansText(line)).join(' ');
    }
    case 'bullets':
    case 'ordered': {
      return itemsText(block.items);
    }
  }
}

/** The body as plain text, markup removed, for a preview or a search excerpt. */
export function articlePlainText(markdown: string): string {
  return parseArticle(markdown)
    .map((block) => blockText(block))
    .join('\n')
    .trim();
}

/** The opening of the body as one line, cut with an ellipsis. */
export function articleExcerpt(markdown: string, max = ARTICLE_EXCERPT_MAX_LENGTH): string {
  const plain = articlePlainText(markdown).replaceAll(/\s+/gu, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

/** An escape that turns text into safe HTML for a text node or a quoted attribute. */
export type Escape = (value: string) => string;

function inlineHtml(spans: readonly InlineSpan[], escape: Escape): string {
  return spans
    .map((span) => {
      switch (span.kind) {
        case 'text': {
          return escape(span.text);
        }
        case 'code': {
          return `<code>${escape(span.text)}</code>`;
        }
        case 'strong': {
          return `<strong>${inlineHtml(span.spans, escape)}</strong>`;
        }
        case 'em': {
          return `<em>${inlineHtml(span.spans, escape)}</em>`;
        }
        case 'link': {
          return `<a href="${escape(span.href)}">${inlineHtml(span.spans, escape)}</a>`;
        }
      }
    })
    .join('');
}

function linesHtml(lines: readonly (readonly InlineSpan[])[], escape: Escape): string {
  return lines.map((line) => inlineHtml(line, escape)).join('<br>');
}

function listHtml(block: ListBlock, escape: Escape): string {
  const tag = block.kind === 'bullets' ? 'ul' : 'ol';
  const items = block.items
    .map(
      (item) =>
        `<li>${inlineHtml(item.spans, escape)}${item.sublist === null ? '' : listHtml(item.sublist, escape)}</li>`,
    )
    .join('');
  return `<${tag}>${items}</${tag}>`;
}

function blockHtml(block: ArticleBlock, escape: Escape): string {
  switch (block.kind) {
    case 'heading': {
      return `<h${String(block.level)}>${inlineHtml(block.spans, escape)}</h${String(block.level)}>`;
    }
    case 'paragraph': {
      return `<p>${linesHtml(block.lines, escape)}</p>`;
    }
    case 'quote': {
      return `<blockquote>${linesHtml(block.lines, escape)}</blockquote>`;
    }
    case 'code': {
      return `<pre><code>${escape(block.text)}</code></pre>`;
    }
    case 'bullets':
    case 'ordered': {
      return listHtml(block, escape);
    }
  }
}

/**
 * The body as HTML, every piece of text passed through `escape`. Only the
 * fixed set of tags the blocks name is ever produced, so the output cannot
 * carry anything the escape did not vet.
 */
export function renderArticleHtml(markdown: string, escape: Escape): string {
  return parseArticle(markdown)
    .map((block) => blockHtml(block, escape))
    .join('\n');
}
