// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  articleExcerpt,
  articlePlainText,
  headingSlug,
  parseArticle,
  parseInline,
  renderArticleHtml,
  safeHref,
} from './article-body.ts';

// The Markdown reader and its two renderers. The AST is the contract the React
// renderer and the HTML renderer share; the HTML renderer must pass every
// piece of text through the injected escape, so a tag typed into the body can
// never become markup.

/** A stand-in for the report's escape, so the test can prove escaping happens. */
function escape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

describe('parseInline', () => {
  it('reads bold, italic, and code, and leaves an unmatched delimiter as text', () => {
    expect(parseInline('a **b** *c* `d`')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'strong', spans: [{ kind: 'text', text: 'b' }] },
      { kind: 'text', text: ' ' },
      { kind: 'em', spans: [{ kind: 'text', text: 'c' }] },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'd' },
    ]);
    // A lone star is not italic; it stays as text.
    expect(parseInline('2 * 3 = 6')).toEqual([{ kind: 'text', text: '2 * 3 = 6' }]);
  });

  it('keeps an opening code or bold delimiter with no partner as plain text', () => {
    // A backtick that never closes is not code; it reads as itself.
    expect(parseInline('a `b')).toEqual([{ kind: 'text', text: 'a `b' }]);
    // A `**` that never closes is not bold; the stars stay as text.
    expect(parseInline('**bold')).toEqual([{ kind: 'text', text: '**bold' }]);
  });
});

describe('parseArticle', () => {
  it('reads headings, paragraphs, lists, quotes, and fenced code', () => {
    const blocks = parseArticle(
      '# Title\n\nA line.\n\n- one\n- two\n\n1. first\n\n> quoted\n\n```\ncode *not* bold\n```',
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      'heading',
      'paragraph',
      'bullets',
      'ordered',
      'quote',
      'code',
    ]);
    const [heading] = blocks;
    expect(heading).toEqual({
      kind: 'heading',
      level: 1,
      spans: [{ kind: 'text', text: 'Title' }],
    });
    // Fenced code is verbatim: the inline reader does not touch it.
    expect(blocks.at(-1)).toEqual({ kind: 'code', text: 'code *not* bold' });
  });

  it('closes a fenced code block at the end of the body when its fence is missing', () => {
    // The opening fence has no partner; everything after it is the code block.
    const blocks = parseArticle('```\nline one\nline two');
    expect(blocks).toEqual([{ kind: 'code', text: 'line one\nline two' }]);
  });

  it('reads up to three heading levels, treats deeper hashes as text, and keeps line breaks', () => {
    expect(parseArticle('### Three')[0]).toMatchObject({ kind: 'heading', level: 3 });
    // Beyond three hashes it is not a heading; it is an ordinary paragraph.
    expect(parseArticle('#### Four')[0]).toMatchObject({ kind: 'paragraph' });
    const [paragraph] = parseArticle('one\ntwo');
    expect(paragraph).toMatchObject({ kind: 'paragraph' });
    expect(paragraph?.kind === 'paragraph' ? paragraph.lines : []).toHaveLength(2);
  });
});

describe('renderArticleHtml', () => {
  it('escapes every piece of text and only emits the tags its blocks name', () => {
    const html = renderArticleHtml('# <b>Hi</b>\n\n**<script>**', escape);
    expect(html).toContain('<h1>&lt;b&gt;Hi&lt;/b&gt;</h1>');
    expect(html).toContain('<strong>&lt;script&gt;</strong>');
    // Nothing the person typed became a real tag.
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<script>');
  });

  it('renders a code block as escaped preformatted text', () => {
    expect(renderArticleHtml('```\n<x> & y\n```', escape)).toBe(
      '<pre><code>&lt;x&gt; &amp; y</code></pre>',
    );
  });

  it('renders lists, a quote, a paragraph line break, and inline italic and code', () => {
    expect(renderArticleHtml('- a\n- b', escape)).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(renderArticleHtml('1. one', escape)).toBe('<ol><li>one</li></ol>');
    expect(renderArticleHtml('> hi *there*', escape)).toBe(
      '<blockquote>hi <em>there</em></blockquote>',
    );
    expect(renderArticleHtml('`x` and text', escape)).toBe('<p><code>x</code> and text</p>');
    expect(renderArticleHtml('one\ntwo', escape)).toBe('<p>one<br>two</p>');
  });
});

describe('articlePlainText and articleExcerpt', () => {
  it('flattens every kind of block to text and cuts an excerpt with an ellipsis', () => {
    expect(articlePlainText('# Title\n\n**Bold** and `code`.')).toBe('Title\nBold and code.');
    // A quote, a code block, an ordered list, and a bullet list each flatten to their text.
    expect(articlePlainText('> quoted\n\n```\ncode\n```\n\n1. first\n\n- point')).toBe(
      'quoted\ncode\nfirst\npoint',
    );
    expect(articleExcerpt('- one\n- two three four', 8)).toBe('one two…');
    // A short body is returned whole, with no ellipsis.
    expect(articleExcerpt('short', 40)).toBe('short');
  });
});

describe('lists', () => {
  it('joins a wrapped item into one, and nests an indented list under its item', () => {
    const [list] = parseArticle('- one\n  wraps on\n- two\n  - inner\n  - other\n- three');
    expect(list?.kind).toBe('bullets');
    const items = list?.kind === 'bullets' ? list.items : [];
    expect(items.map((item) => item.spans)).toEqual([
      [{ kind: 'text', text: 'one wraps on' }],
      [{ kind: 'text', text: 'two' }],
      [{ kind: 'text', text: 'three' }],
    ]);
    expect(items[1]?.sublist).toEqual({
      kind: 'bullets',
      items: [
        { spans: [{ kind: 'text', text: 'inner' }], sublist: null },
        { spans: [{ kind: 'text', text: 'other' }], sublist: null },
      ],
    });
    expect(items[0]?.sublist).toBeNull();
    expect(renderArticleHtml('- a\n  - b', escape)).toBe('<ul><li>a<ul><li>b</li></ul></li></ul>');
  });

  it('keeps counting a numbered list spaced out with blank lines, and stops at a heading', () => {
    const blocks = parseArticle('1. first\n\n2. second\n\n# Next');
    expect(blocks.map((block) => block.kind)).toEqual(['ordered', 'heading']);
    expect(blocks[0]?.kind === 'ordered' ? blocks[0].items : []).toHaveLength(2);
    // A code span broken across lines inside an item is one span once the item is joined.
    expect(articlePlainText('- `GET\n/api/x` lists')).toBe('GET /api/x lists');
  });
});

describe('document mode', () => {
  it('reads links to this app, anchors, and https, and leaves anything else as text', () => {
    const document = { document: true };
    expect(parseInline('[Guide](/help/offline#keep)', document)).toEqual([
      { kind: 'link', href: '/help/offline#keep', spans: [{ kind: 'text', text: 'Guide' }] },
    ]);
    expect(parseInline('<https://example.com/a>', document)).toEqual([
      {
        kind: 'link',
        href: 'https://example.com/a',
        spans: [{ kind: 'text', text: 'https://example.com/a' }],
      },
    ]);
    // A script, another host by a protocol-relative address, and anything not https are not links.
    for (const href of ['javascript:alert(1)', '//evil.example/x', 'ftp://example.com']) {
      expect(parseInline(`[x](${href})`, document)).toEqual([
        { kind: 'text', text: `[x](${href})` },
      ]);
      expect(safeHref(href)).toBe(false);
    }
    expect(safeHref('#section')).toBe(true);
  });

  it('never reads a link in an article', () => {
    expect(parseInline('[Guide](/help)')).toEqual([{ kind: 'text', text: '[Guide](/help)' }]);
    expect(renderArticleHtml('[x](/y)', escape)).toBe('<p>[x](/y)</p>');
  });

  it('joins a wrapped paragraph into one line, where an article keeps the break', () => {
    const [joined] = parseArticle('one\ntwo', { document: true });
    expect(joined).toEqual({ kind: 'paragraph', lines: [[{ kind: 'text', text: 'one two' }]] });
    const [kept] = parseArticle('one\ntwo');
    expect(kept?.kind === 'paragraph' ? kept.lines : []).toHaveLength(2);
  });

  it('reads the formatter’s _italic_ and backslash escapes, but not an underscore inside a word', () => {
    const document = { document: true };
    expect(parseInline('an _old_ one', document)).toEqual([
      { kind: 'text', text: 'an ' },
      { kind: 'em', spans: [{ kind: 'text', text: 'old' }] },
      { kind: 'text', text: ' one' },
    ]);
    expect(parseInline('the share_viewed action', document)).toEqual([
      { kind: 'text', text: 'the share_viewed action' },
    ]);
    expect(parseInline(String.raw`2 \* 3 and \_x\_`, document)).toEqual([
      { kind: 'text', text: '2 * 3 and _x_' },
    ]);
    // An article keeps both exactly as typed.
    expect(parseInline(String.raw`an _old_ one \*`)).toEqual([
      { kind: 'text', text: String.raw`an _old_ one \*` },
    ]);
  });

  it('names a heading by its text for its anchor', () => {
    expect(headingSlug(parseInline('Ports & **links**'))).toBe('ports-links');
    expect(headingSlug(parseInline("Read a run's page"))).toBe('read-a-run-s-page');
  });
});
