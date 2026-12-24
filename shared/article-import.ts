// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ARTICLE_BODY_MAX_LENGTH } from './constants.ts';

// Turning a file into an article body. The editor reads a .txt, .md, .csv,
// .json, .log, or .html file's text — either one already uploaded as an
// attachment (fetched through the file route) or one pasted/picked directly —
// and this decides what the body becomes. Text and Markdown go in as they are;
// a CSV or JSON file goes in fenced as code, so its columns and braces survive
// rather than being mangled by the Markdown reader. A PDF is honest about its
// limit: a Worker (and the browser) cannot extract PDF text reliably, so no
// body is produced and the caller is told to attach the PDF to the node instead
// of storing a bad extraction.

/** Extensions whose bytes are UTF-8 text the editor can read into a body. */
export const IMPORTABLE_TEXT_EXTENSIONS = [
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'log',
  'html',
  'htm',
] as const;
/** Every extension the import control offers, PDF included (for the honest note). */
export const IMPORTABLE_EXTENSIONS = [...IMPORTABLE_TEXT_EXTENSIONS, 'pdf'] as const;

/** The file picker's `accept` attribute for the import control. */
export const ARTICLE_IMPORT_ACCEPT = IMPORTABLE_EXTENSIONS.map((extension) => `.${extension}`).join(
  ',',
);

const FENCED_EXTENSIONS: ReadonlySet<string> = new Set(['csv', 'json']);
/** A saved web page or an exported document: read as its words, never kept as HTML. */
const HTML_EXTENSIONS: ReadonlySet<string> = new Set(['html', 'htm']);

/** The message a PDF import leaves instead of a body: text extraction is not attempted. */
export const PDF_IMPORT_NOTE =
  'A PDF’s text cannot be extracted here, so nothing was imported. Attach the PDF under Files instead, so it stays beside the article.';

/** The message an over-long file leaves when its text is cut to the body limit. */
export const TRUNCATED_IMPORT_NOTE = 'The file was longer than the maximum, so its end was cut.';

export interface ArticleImport {
  /** What to put in the body; '' when nothing could be imported (a PDF). */
  readonly body: string;
  /** A note for the person, or '' when the import was clean. */
  readonly note: string;
}

/** The lower-case extension of a file name, '' when it has none. */
export function importExtensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot <= 0 ? '' : filename.slice(dot + 1).toLowerCase();
}

/** Whether a file name is one the import control accepts. */
export function isImportableFilename(filename: string): boolean {
  return (IMPORTABLE_EXTENSIONS as readonly string[]).includes(importExtensionOf(filename));
}

function bounded(body: string): ArticleImport {
  return body.length > ARTICLE_BODY_MAX_LENGTH
    ? { body: body.slice(0, ARTICLE_BODY_MAX_LENGTH), note: TRUNCATED_IMPORT_NOTE }
    : { body, note: '' };
}

/**
 * The body an imported file becomes. `text` is the file's decoded UTF-8 text,
 * or null for a PDF (whose bytes are not text). A name whose extension the
 * import does not accept throws, so an unexpected file never lands as a body
 * silently.
 */
export function importFileToArticleBody(filename: string, text: string | null): ArticleImport {
  const extension = importExtensionOf(filename);
  if (extension === 'pdf') {
    return { body: '', note: PDF_IMPORT_NOTE };
  }
  if (!(IMPORTABLE_TEXT_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new Error(`A .${extension || '?'} file cannot be imported into an article`);
  }
  if (text === null) {
    throw new Error('The file had no text to import');
  }
  if (HTML_EXTENSIONS.has(extension)) {
    return htmlToArticleBody(text);
  }
  const normalised = text.replaceAll(/\r\n?/gu, '\n');
  if (FENCED_EXTENSIONS.has(extension)) {
    return bounded(`\`\`\`\n${normalised.replace(/\n+$/u, '')}\n\`\`\`\n`);
  }
  return bounded(normalised);
}

// --- HTML ---------------------------------------------------
//
// An IT Glue document and a Hudu article are HTML. An article body is never
// HTML (shared/article-body.ts), so an imported page is turned into the same
// small Markdown the editor writes: headings, paragraphs, lists, quotes, code,
// and bold or italic text. Everything else is reduced to its words — a table
// to one line per row with its cells between bars, a link to its words with
// the address after them in brackets, an image to its description — and
// nothing that runs survives: a script, a style sheet, a frame, an embedded
// object, an event handler, or a comment is dropped whole, contents and all.
// This is a reading of the markup, not a browser's: it needs no DOM, so the
// browser, the Worker, and the tests read a page the same way, and since its
// output is inert text it does not have to get every corner of HTML right to
// be safe — only to be readable.

/** Elements dropped whole, with everything inside them. */
const DROPPED_ELEMENTS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'head',
  'title',
  'template',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'select',
  'textarea',
  'canvas',
  'audio',
  'video',
  'button',
  'form',
]);

/** Elements that end the paragraph they are in. */
const BLOCK_ELEMENTS: ReadonlySet<string> = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'address',
  'dl',
  'dt',
  'dd',
  'table',
  'caption',
  'hr',
  'center',
  'details',
  'summary',
  'fieldset',
  'legend',
]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
  deg: '°',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  times: '×',
  divide: '÷',
  plusmn: '±',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  rarr: '→',
  larr: '←',
  harr: '↔',
  check: '✓',
};

/** The largest code point a character reference may name. */
const MAX_CODE_POINT = 0x10_ff_ff;
const HEX = 16;
const DECIMAL = 10;
const HEADING_TAG = /^h([1-6])$/u;
/** Deeper HTML headings fold into the third level, the deepest an article has. */
const DEEPEST_HEADING = 3;
const ENTITY = /&(?:#x([\da-f]+)|#(\d+)|([a-z][a-z\d]{1,31}));?/giu;
const TAG = /^<\/?([a-z][a-z\d-]*)\b([^>]*)>/iu;
const ATTRIBUTE = (name: string) =>
  new RegExp(String.raw`\b${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'iu');

/** Text with its character references read: `&amp;` is `&`, `&#8217;` is `’`. */
export function decodeEntities(text: string): string {
  return text.replaceAll(
    ENTITY,
    (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
      if (name !== undefined) {
        return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
      }
      const code =
        hex === undefined ? Number.parseInt(decimal ?? '', DECIMAL) : Number.parseInt(hex, HEX);
      // A reference to nothing, a control character, or past Unicode reads as nothing.
      const control = code < SPACE_CODE && code !== NEWLINE_CODE && code !== TAB_CODE;
      return code > MAX_CODE_POINT || control ? '' : String.fromCodePoint(code);
    },
  );
}

const SPACE_CODE = 0x20;
const NEWLINE_CODE = 0x0a;
const TAB_CODE = 0x09;

/** Words to append after `before`, with the space between two runs of text written once. */
function joined(before: string, words: string): string {
  return before.endsWith(' ') && words.startsWith(' ') ? words.slice(1) : words;
}

/** An attribute's value on a tag, decoded, or '' when the tag has none. */
function attribute(attributes: string, name: string): string {
  const match = ATTRIBUTE(name).exec(attributes);
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

/** What a list is: bullets or numbers, and how many items it has written. */
interface OpenList {
  readonly ordered: boolean;
  count: number;
}

/** The body being written: finished blocks, and the line under way. */
class MarkdownWriter {
  private readonly blocks: string[] = [];
  private lines: string[] = [];
  private line = '';
  private prefix = '';
  private readonly lists: OpenList[] = [];
  private quoteDepth = 0;
  private bold = 0;
  private italic = 0;
  /** Inside a `<pre>`: text is kept as it is, spaces and breaks included. */
  preformatted = 0;
  private pre = '';
  /** Inside a table row: its cells so far. */
  private cells: string[] | null = null;
  private cell = '';
  /** The links open around the text, each with its address and the words so far. */
  private readonly links: { href: string; words: string }[] = [];

  text(raw: string): void {
    if (this.preformatted > 0) {
      this.pre += decodeEntities(raw);
      return;
    }
    const words = decodeEntities(raw).replaceAll(/\s+/gu, ' ');
    for (const link of this.links) {
      link.words += words;
    }
    if (this.cells !== null) {
      this.cell += joined(this.cell, words);
      return;
    }
    if (this.line === '' && words.trim() === '') {
      return;
    }
    this.line += this.line === '' ? words.trimStart() : joined(this.line, words);
  }

  /** Bold or italic text opens and closes around what it holds. */
  emphasis(kind: 'bold' | 'italic', opening: boolean): void {
    const mark = kind === 'bold' ? '**' : '*';
    const depth = kind === 'bold' ? this.bold : this.italic;
    if (opening) {
      if (depth === 0) {
        this.inline(mark);
      }
      this.adjust(kind, 1);
    } else if (depth > 0) {
      this.adjust(kind, -1);
      if (depth === 1) {
        this.closeInline(mark);
      }
    }
  }

  private adjust(kind: 'bold' | 'italic', by: number): void {
    if (kind === 'bold') {
      this.bold += by;
    } else {
      this.italic += by;
    }
  }

  inline(mark: string): void {
    if (this.cells === null && this.preformatted === 0) {
      this.line += mark;
    }
  }

  /** Close a mark, or take back an opening that held nothing. */
  closeInline(mark: string): void {
    if (this.cells !== null || this.preformatted > 0) {
      return;
    }
    this.line = this.line.endsWith(mark)
      ? this.line.slice(0, -mark.length)
      : `${this.line.trimEnd()}${mark}`;
  }

  linkStart(href: string): void {
    this.links.push({ href, words: '' });
  }

  /** A link closes as its words, and its address after them in brackets when it says more. */
  linkEnd(): void {
    const link = this.links.pop();
    if (link === undefined || !/^https?:\/\//iu.test(link.href)) {
      return;
    }
    const words = link.words.trim();
    this.text(words === '' ? link.href : words === link.href ? '' : ` (${link.href})`);
  }

  breakLine(): void {
    if (this.preformatted > 0) {
      this.pre += '\n';
      return;
    }
    if (this.cells !== null) {
      this.cell += ' ';
      return;
    }
    if (this.line.trim() !== '') {
      this.lines.push(this.prefix + this.line.trim());
    }
    this.line = '';
  }

  /** End the paragraph, heading, or item under way. */
  endBlock(): void {
    this.breakLine();
    if (this.lines.length > 0) {
      this.blocks.push(this.lines.join('\n'));
    }
    this.lines = [];
    this.prefix = this.quotePrefix();
  }

  private quotePrefix(): string {
    return '> '.repeat(this.quoteDepth);
  }

  heading(level: number): void {
    this.endBlock();
    this.prefix = `${this.quotePrefix()}${'#'.repeat(Math.min(level, DEEPEST_HEADING))} `;
  }

  quote(opening: boolean): void {
    this.endBlock();
    this.quoteDepth = Math.max(0, this.quoteDepth + (opening ? 1 : -1));
    this.prefix = this.quotePrefix();
  }

  list(opening: boolean, ordered: boolean): void {
    this.breakLine();
    if (opening) {
      this.lists.push({ ordered, count: 0 });
    } else {
      this.lists.pop();
      if (this.lists.length === 0) {
        this.endBlock();
      }
    }
  }

  item(): void {
    this.breakLine();
    const list = this.lists.at(-1);
    if (list === undefined) {
      this.endBlock();
      this.prefix = `${this.quotePrefix()}- `;
      return;
    }
    list.count += 1;
    // An article nests a list one level deep; deeper ones read at that level.
    const indent = this.lists.length > 1 ? '  ' : '';
    const marker = list.ordered ? `${String(list.count)}.` : '-';
    this.prefix = `${this.quotePrefix()}${indent}${marker} `;
  }

  /** A list item's text continues on its line; anything after it is a new line. */
  endItem(): void {
    this.breakLine();
    this.prefix = this.quotePrefix();
  }

  preStart(): void {
    this.endBlock();
    this.preformatted += 1;
  }

  preEnd(): void {
    this.preformatted = Math.max(0, this.preformatted - 1);
    if (this.preformatted === 0) {
      const body = this.pre.replaceAll(/^\n+|\n+$/gu, '').replaceAll('```', "'''");
      if (body !== '') {
        this.blocks.push(`\`\`\`\n${body}\n\`\`\``);
      }
      this.pre = '';
    }
  }

  rowStart(): void {
    this.breakLine();
    this.cells = [];
    this.cell = '';
  }

  cellEnd(): void {
    if (this.cells !== null) {
      this.cells.push(this.cell.trim());
      this.cell = '';
    }
  }

  rowEnd(): void {
    if (this.cells === null) {
      return;
    }
    if (this.cell.trim() !== '') {
      this.cellEnd();
    }
    const cells = this.cells.filter((value, index, all) => value !== '' || index < all.length - 1);
    this.cells = null;
    if (cells.some((value) => value !== '')) {
      this.lines.push(this.prefix + cells.join(' | '));
    }
  }

  done(): string {
    this.rowEnd();
    if (this.preformatted > 0) {
      this.preformatted = 1;
      this.preEnd();
    }
    this.endBlock();
    return `${this.blocks.join('\n\n')}\n`.replace(/^\n$/u, '');
  }
}

/** Where the element that starts at `from` ends, past its closing tag; the text's end when it never closes. */
function skipElement(html: string, from: number, name: string): number {
  const close = new RegExp(String.raw`</${name}\s*>`, 'iu');
  const match = close.exec(html.slice(from));
  return match === null ? html.length : from + match.index + match[0].length;
}

/** Act on one tag. */
function onTag(out: MarkdownWriter, name: string, closing: boolean, attributes: string): void {
  const heading = HEADING_TAG.exec(name);
  if (heading !== null) {
    if (closing) {
      out.endBlock();
    } else {
      out.heading(Number(heading[1]));
    }
    return;
  }
  switch (name) {
    case 'br': {
      out.breakLine();
      return;
    }
    case 'strong':
    case 'b': {
      out.emphasis('bold', !closing);
      return;
    }
    case 'em':
    case 'i': {
      out.emphasis('italic', !closing);
      return;
    }
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt': {
      if (out.preformatted === 0) {
        out[closing ? 'closeInline' : 'inline']('`');
      }
      return;
    }
    case 'pre': {
      if (closing) {
        out.preEnd();
      } else {
        out.preStart();
      }
      return;
    }
    case 'blockquote': {
      out.quote(!closing);
      return;
    }
    case 'ul':
    case 'ol': {
      out.list(!closing, name === 'ol');
      return;
    }
    case 'li': {
      if (closing) {
        out.endItem();
      } else {
        out.item();
      }
      return;
    }
    case 'tr': {
      if (closing) {
        out.rowEnd();
      } else {
        out.rowStart();
      }
      return;
    }
    case 'td':
    case 'th': {
      if (closing) {
        out.cellEnd();
      }
      return;
    }
    case 'a': {
      if (closing) {
        out.linkEnd();
      } else {
        out.linkStart(attribute(attributes, 'href'));
      }
      return;
    }
    case 'img': {
      const alt = attribute(attributes, 'alt');
      out.text(alt === '' ? ' [image] ' : ` [image: ${alt}] `);
      return;
    }
    default: {
      if (BLOCK_ELEMENTS.has(name)) {
        out.endBlock();
      }
    }
  }
}

/**
 * HTML as an article body: the page's words in the editor's Markdown, with
 * everything that runs dropped. Bounded to the body's length like any import,
 * with the note saying so when the end was cut.
 */
export function htmlToArticleBody(html: string): ArticleImport {
  const out = new MarkdownWriter();
  let index = 0;
  const source = html.replaceAll(/\r\n?/gu, '\n');
  while (index < source.length) {
    const next = source.indexOf('<', index);
    if (next === -1) {
      out.text(source.slice(index));
      break;
    }
    if (next > index) {
      out.text(source.slice(index, next));
    }
    const rest = source.slice(next);
    if (rest.startsWith('<!--')) {
      const end = source.indexOf('-->', next + '<!--'.length);
      index = end === -1 ? source.length : end + '-->'.length;
      continue;
    }
    if (rest.startsWith('<!') || rest.startsWith('<?')) {
      const end = source.indexOf('>', next);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    const tag = TAG.exec(rest);
    if (tag === null) {
      // A lone `<` that opens no tag is a character of the text.
      out.text('<');
      index = next + 1;
      continue;
    }
    const name = (tag[1] ?? '').toLowerCase();
    const closing = rest.startsWith('</');
    index = next + tag[0].length;
    if (!closing && DROPPED_ELEMENTS.has(name)) {
      index = skipElement(source, index, name);
      continue;
    }
    onTag(out, name, closing, tag[2] ?? '');
  }
  return bounded(out.done());
}
