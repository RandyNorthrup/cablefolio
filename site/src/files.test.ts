// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  AI_CRAWLERS,
  atomFeed,
  humansTxt,
  llmsFullTxt,
  llmsTxt,
  robotsTxt,
  rssFeed,
  searchIndex,
  securityTxt,
  sitemapXml,
} from './files.ts';
import type { Page } from './model.ts';

function page(path: string, overrides: Partial<Page> = {}): Page {
  return {
    path,
    title: `Title of ${path}`,
    name: `Name of ${path}`,
    description: `What ${path} is about, in a sentence that stands on its own.`,
    group: 'Product',
    kicker: 'Feature',
    crumbs: [],
    sources: [],
    indexable: true,
    jsonLd: [],
    body: null,
    markdown: `# Name of ${path}\n\nThe **twin** of [the page](https://cablefolio.com${path}).\n`,
    ...overrides,
  };
}

const PAGES = [
  page('/'),
  page('/features/racks-and-elevations/'),
  page('/help/offline/', { group: 'Help center', kicker: 'Field work' }),
  page('/privacy/', { group: 'Legal' }),
  page('/help/search/', { indexable: false }),
  page('/404.html', { indexable: false }),
];
const INDEXABLE = PAGES.filter((each) => each.indexable);

describe('sitemapXml', () => {
  it('lists every indexable page by its canonical URL with its lastmod, and nothing else', () => {
    const xml = sitemapXml(PAGES, (each) => (each.path === '/' ? '2026-11-01' : '2026-11-13'));
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map((match) => match[1]);
    expect(locs).toEqual(INDEXABLE.map((each) => `https://cablefolio.com${each.path}`));
    expect(xml).toContain(
      '<url><loc>https://cablefolio.com/</loc><lastmod>2026-11-01</lastmod></url>',
    );
    expect(xml).not.toContain('/404.html');
    expect(xml).not.toContain('/help/search/');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });
});

describe('robotsTxt', () => {
  it('allows everyone, names every AI crawler explicitly, and points at the sitemap', () => {
    const robots = robotsTxt();
    expect(robots).toContain('User-agent: *\nAllow: /');
    for (const agent of AI_CRAWLERS) {
      expect(robots).toContain(`User-agent: ${agent}\nAllow: /`);
    }
    expect(robots).not.toMatch(/Disallow/u);
    expect(robots).toContain('Sitemap: https://cablefolio.com/sitemap.xml');
    expect(AI_CRAWLERS).toEqual(
      expect.arrayContaining([
        'GPTBot',
        'OAI-SearchBot',
        'ChatGPT-User',
        'ClaudeBot',
        'Claude-User',
        'PerplexityBot',
        'Google-Extended',
        'Applebot-Extended',
        'CCBot',
      ]),
    );
  });
});

describe('llmsTxt', () => {
  it('opens with the name and a one-line summary, and lists every indexable page by its markdown twin', () => {
    const llms = llmsTxt(PAGES);
    expect(llms.startsWith('# Cablefolio\n\n> Cablefolio is ')).toBe(true);
    for (const each of INDEXABLE) {
      const twin = each.path === '/' ? '/index.md' : `${each.path.slice(0, -1)}.md`;
      expect(llms).toContain(
        `- [${each.name}](https://cablefolio.com${twin}): ${each.description}`,
      );
    }
    expect(llms).not.toContain('/404');
    expect(llms).not.toContain('/help/search');
  });

  it('groups pages under their sections and puts the legal pages under Optional', () => {
    const llms = llmsTxt(PAGES);
    expect(llms.indexOf('## Product')).toBeLessThan(llms.indexOf('## Help center'));
    expect(llms.indexOf('## Optional')).toBeGreaterThan(llms.indexOf('## Help center'));
    expect(llms.slice(llms.indexOf('## Optional'))).toContain('/privacy.md');
  });
});

describe('llmsFullTxt', () => {
  it('carries every indexable page whole, each under its canonical URL', () => {
    const full = llmsFullTxt(PAGES);
    for (const each of INDEXABLE) {
      expect(full).toContain(
        `<!-- https://cablefolio.com${each.path} -->\n\n# Name of ${each.path}`,
      );
    }
    expect(full).not.toContain('/404.html');
  });
});

describe('securityTxt and humansTxt', () => {
  it('names a contact and expires within a year of the build', () => {
    const now = new Date('2026-11-13T00:00:00Z');
    const text = securityTxt(now);
    expect(text).toContain('Contact: mailto:support@cablefolio.com');
    const expires = Date.parse(/^Expires: (\S+)$/mu.exec(text)?.[1] ?? '');
    expect(expires).toBeGreaterThan(now.getTime());
    expect(expires - now.getTime()).toBeLessThan(365 * 86_400_000);
    expect(text).toContain('Canonical: https://cablefolio.com/.well-known/security.txt');
  });

  it('says who makes the site and when it last changed', () => {
    expect(humansTxt('2026-11-13')).toContain('Last update: 2026-11-13');
  });
});

describe('the changelog feeds', () => {
  const entries = [
    {
      version: '3.3.1',
      date: '2026-11-13',
      anchor: 'v3-3-1',
      html: '<p>One <em>date</em> formatter & more</p>',
    },
    { version: '3.3.0', date: '2026-11-12', anchor: 'v3-3-0', html: '<p>Earlier</p>' },
  ];

  it('writes RSS with one escaped item per release, linked to its place on /changelog/', () => {
    const rss = rssFeed(entries);
    expect(rss.match(/<item>/gu)).toHaveLength(2);
    expect(rss).toContain('<link>https://cablefolio.com/changelog/#v3-3-1</link>');
    expect(rss).toContain('&lt;p&gt;One &lt;em&gt;date&lt;/em&gt; formatter &amp; more&lt;/p&gt;');
    expect(rss).toContain('<pubDate>Fri, 13 Nov 2026 00:00:00 GMT</pubDate>');
  });

  it('writes Atom updated at the newest release', () => {
    const atom = atomFeed(entries);
    expect(atom).toContain('<updated>2026-11-13T00:00:00Z</updated>');
    expect(atom.match(/<entry>/gu)).toHaveLength(2);
  });
});

describe('searchIndex', () => {
  it('indexes every indexable page, help first, as words without markup or link targets', () => {
    const index = searchIndex(PAGES);
    expect(index.map((entry) => entry.url)).toEqual([
      '/help/offline/',
      '/',
      '/features/racks-and-elevations/',
      '/privacy/',
    ]);
    expect(index[0]?.group).toBe('Field work');
    expect(index[0]?.text).toBe('Name of /help/offline/ The twin of the page .');
  });
});
