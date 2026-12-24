// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { parseArticle } from '../../shared/article-body.ts';
import { linkResolver } from './links.ts';
import { blocksMarkdown, tableMarkdown } from './markdown.ts';
import { absolute, htmlFile, isPagePath, NOT_FOUND_PATH, ogImagePath, twinPath } from './paths.ts';

const resolve = linkResolver(
  new Set(['/', '/help/offline/', '/features/api-and-webhooks/']),
  new Set(['/llms.txt']),
);

describe('linkResolver', () => {
  it('serves the guide’s app paths at the site’s address for the same article, anchor kept', () => {
    expect(resolve('/help/offline')).toBe('/help/offline/');
    expect(resolve('/help/offline#what-needs-a-connection')).toBe(
      '/help/offline/#what-needs-a-connection',
    );
    expect(resolve('/help/offline/')).toBe('/help/offline/');
  });

  it('maps an app screen to its nearest page, or to plain text', () => {
    expect(resolve('/api-reference')).toBe('/features/api-and-webhooks/');
    expect(resolve('/recycle-bin')).toBeNull();
  });

  it('passes anchors, https addresses, and the site’s own files through', () => {
    expect(resolve('#top')).toBe('#top');
    expect(resolve('https://example.com/x')).toBe('https://example.com/x');
    expect(resolve('/llms.txt')).toBe('/llms.txt');
  });

  it('fails the build on a link that names nothing, rather than publish it broken', () => {
    expect(() => resolve('/settings/naming')).toThrow(/names no page/u);
  });
});

describe('blocksMarkdown', () => {
  it('writes the blocks back as Markdown, links absolute, app-only links as their words', () => {
    const blocks = parseArticle(
      '## Keep it\n\n1. Open [Offline](/help/offline#watch-the-queue).\n2. See [the bin](/recycle-bin).\n\n> A *note* with `code` and a literal \\* star.',
      { document: true },
    );
    expect(blocksMarkdown(blocks, resolve, 1)).toBe(
      [
        '### Keep it',
        '',
        '1. Open [Offline](https://cablefolio.com/help/offline/#watch-the-queue).',
        '2. See the bin.',
        '',
        '> A *note* with `code` and a literal \\* star.',
      ].join('\n'),
    );
  });

  it('writes tables with escaped pipes', () => {
    expect(tableMarkdown(['A', 'B'], [['x | y', 'z']])).toBe(
      '| A | B |\n| --- | --- |\n| x \\| y | z |',
    );
  });
});

describe('the addressing rules', () => {
  it('gives every page one address with a trailing slash, a twin, a file, and a card', () => {
    expect(isPagePath('/')).toBe(true);
    expect(isPagePath('/features/racks/')).toBe(true);
    expect(isPagePath('/features/racks')).toBe(false);
    expect(isPagePath('/Features/')).toBe(false);
    expect(twinPath('/')).toBe('/index.md');
    expect(twinPath('/features/racks/')).toBe('/features/racks.md');
    expect(htmlFile('/')).toBe('index.html');
    expect(htmlFile('/help/offline/')).toBe('help/offline/index.html');
    expect(htmlFile(NOT_FOUND_PATH)).toBe('404.html');
    expect(ogImagePath('/')).toBe('/og/home.png');
    expect(ogImagePath('/help/topics/field-work/')).toBe('/og/help-topics-field-work.png');
    expect(ogImagePath(NOT_FOUND_PATH)).toBe('/og/404.png');
    expect(absolute('/pricing/')).toBe('https://cablefolio.com/pricing/');
  });
});
