// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { readPlanConfig } from '../../scripts/vite-app-name.ts';
import { SITE } from '../config.ts';
import {
  type BuiltFiles,
  checkOpening,
  checkPricing,
  checkSite,
  fileOfAddress,
  pathOfFile,
} from './checks.ts';
import { AI_CRAWLERS } from './files.ts';

// The site gate over a tiny built site: one that passes, and each way it can
// be broken making exactly the matching complaint.

const ORIGIN = 'https://cablefolio.com';
const GRAPH = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [{ '@type': 'WebPage' }],
});

function html(path: string, body: string, extra = ''): string {
  const twin = path === '/' ? '/index.md' : `${path.slice(0, -1)}.md`;
  return `<!doctype html><html lang="en"><head><title>Page ${path}</title><meta name="description" content="A description of ${path} that is long enough to stand alone as a summary."><meta name="robots" content="index, follow"><link rel="canonical" href="${ORIGIN}${path}"><link rel="alternate" href="${twin}" type="text/markdown">${extra}<script type="application/ld+json">${GRAPH}</script></head><body><main id="main"><h1>Page</h1>${body}</main></body></html>`;
}

function good(): Map<string, string> {
  return new Map([
    [
      'index.html',
      html(
        '/',
        '<a href="/help/offline/#keep">Offline</a> <a href="#main">Top</a> <img src="/og/home.png" alt="Card">',
      ),
    ],
    ['index.md', '# Home\n'],
    [
      'help/offline/index.html',
      html(
        '/help/offline/',
        '<article data-source="docs/guide/11-offline.md"><h2 id="keep">Keep</h2></article>',
      ),
    ],
    ['help/offline.md', '# Offline\n'],
    [
      'sitemap.xml',
      `<urlset><url><loc>${ORIGIN}/</loc><lastmod>2026-11-13</lastmod></url><url><loc>${ORIGIN}/help/offline/</loc><lastmod>2026-11-13</lastmod></url></urlset>`,
    ],
    ['llms.txt', `- [Home](${ORIGIN}/index.md): x\n- [Offline](${ORIGIN}/help/offline.md): y\n`],
    ['llms-full.txt', `<!-- ${ORIGIN}/ -->\n<!-- ${ORIGIN}/help/offline/ -->\n`],
    [
      'robots.txt',
      `${AI_CRAWLERS.map((agent) => `User-agent: ${agent}\nAllow: /`).join('\n')}\nSitemap: ${ORIGIN}/sitemap.xml\n`,
    ],
    [
      '.well-known/security.txt',
      `Contact: mailto:support@cablefolio.com\nExpires: ${new Date(Date.now() + 86_400_000).toISOString()}\n`,
    ],
  ]);
}

function files(text: Map<string, string>, overrides: Partial<BuiltFiles> = {}): BuiltFiles {
  return {
    text,
    binary: new Set(['og/home.png', 'og/help-offline.png']),
    pngSize: (file) => (file.startsWith('og/') ? { width: 1200, height: 630 } : null),
    sourceExists: (file) => file === 'docs/guide/11-offline.md',
    articleSources: ['docs/guide/11-offline.md'],
    ...overrides,
  };
}

/** Problems other than the keyword clusters, whose pages a tiny site does not have. */
function problems(built: BuiltFiles): string[] {
  return checkSite(built).filter((problem) => !problem.startsWith('keyword cluster'));
}

describe('checkSite', () => {
  it('passes a site whose pages, listings, links, and sources all add up', () => {
    expect(problems(files(good()))).toEqual([]);
  });

  it('fails a page the sitemap leaves out, or one llms.txt leaves out', () => {
    const text = good();
    text.set(
      'sitemap.xml',
      `<urlset><url><loc>${ORIGIN}/</loc><lastmod>2026-11-13</lastmod></url></urlset>`,
    );
    text.set('llms.txt', `- [Home](${ORIGIN}/index.md): x\n`);
    expect(problems(files(text))).toEqual([
      `sitemap.xml leaves out ${ORIGIN}/help/offline/`,
      'llms.txt leaves out /help/offline/',
    ]);
  });

  it('fails a broken link, a missing anchor, and an address without its trailing slash', () => {
    const text = good();
    text.set(
      'index.html',
      html(
        '/',
        '<a href="/help/nowhere/">x</a> <a href="/help/offline/#gone">y</a> <a href="/help/offline">z</a> <img src="/og/home.png" alt="">',
      ),
    );
    expect(problems(files(text))).toEqual([
      '/: /help/nowhere/ leads nowhere',
      '/: /help/offline/#gone names no element on its page',
      '/: /help/offline has no trailing slash',
    ]);
  });

  it('fails JSON-LD that does not parse, a missing description, and a second h1', () => {
    const text = good();
    text.set(
      'help/offline/index.html',
      html(
        '/help/offline/',
        '<h1>Again</h1><article data-source="docs/guide/11-offline.md"><h2 id="keep">Keep</h2></article>',
      )
        .replace(GRAPH, '{"@graph": [')
        .replace(/<meta name="description" content="[^"]*">/u, ''),
    );
    expect(problems(files(text))).toEqual([
      '/help/offline/: the description is missing or not 50–320 characters',
      '/help/offline/: 2 h1 headings, not one',
      '/help/offline/: JSON-LD does not parse',
    ]);
  });

  it('fails an unfilled placeholder and the former name anywhere in the output', () => {
    const text = good();
    text.set('help/offline.md', '# Offline\n\n{{APP_NAME}} keeps Project Map working.\n');
    expect(problems(files(text))).toEqual([
      'help/offline.md: an unfilled {{PLACEHOLDER}}',
      'help/offline.md: still says "Project Map"',
    ]);
  });

  it('fails a help article without a source file, and a guide file without an article', () => {
    expect(
      problems(
        files(good(), {
          sourceExists: () => false,
          articleSources: ['docs/guide/11-offline.md', 'docs/guide/12-search-and-shortcuts.md'],
        }),
      ),
    ).toEqual([
      '/help/offline/: its source docs/guide/11-offline.md does not exist',
      'docs/guide/12-search-and-shortcuts.md has no help center article',
    ]);
  });

  it('fails a duplicate id, an image without alt text, and a missing OG card', () => {
    const text = good();
    text.set('index.html', html('/', '<p id="main">x</p><img src="/og/home.png">'));
    expect(
      problems(
        files(text, {
          pngSize: (file) => (file === 'og/home.png' ? null : { width: 1200, height: 630 }),
        }),
      ),
    ).toEqual([
      '/: no 1200×630 OG card at /og/home.png',
      '/: the id "main" is used twice',
      '/: 1 image(s) without alt text',
    ]);
  });

  it('holds the keyword clusters to their pages and refuses monitoring terms', () => {
    const text = good();
    text.set(
      'index.html',
      html('/', '').replace('<title>Page /</title>', '<title>Network monitoring</title>'),
    );
    const found = checkSite(files(text));
    expect(found).toContain('/: the title or description targets "network monitoring"');
    expect(found).toContain(
      'keyword cluster "Racks and patch panels": /features/racks-and-elevations/ does not exist',
    );
  });
});

describe('checkSite, the rest of what it refuses', () => {
  it('fails a wrong canonical, a missing twin, and a page neither indexable nor noindex', () => {
    const text = good();
    text.set(
      'index.html',
      html('/', '<img src="/og/home.png" alt="Card">').replace(
        '<link rel="canonical" href="https://cablefolio.com/">',
        '<link rel="canonical" href="https://elsewhere.test/">',
      ),
    );
    text.delete('help/offline.md');
    text.set('extra/index.html', html('/extra/', '').replace('index, follow', 'none'));
    const found = problems(
      files(text, { binary: new Set(['og/home.png', 'og/help-offline.png', 'og/extra.png']) }),
    );
    expect(found).toContain('/: the canonical URL is https://elsewhere.test/');
    expect(found).toContain('/help/offline/: no markdown twin at /help/offline.md');
    expect(found).toContain('/extra/: neither indexable nor noindex');
  });

  it('fails JSON-LD that is not a schema.org graph, or a node without a type', () => {
    const text = good();
    text.set(
      'index.html',
      html('/', '<img src="/og/home.png" alt="Card">').replace(GRAPH, '{"@graph":[]}'),
    );
    text.set(
      'help/offline/index.html',
      html(
        '/help/offline/',
        '<article data-source="docs/guide/11-offline.md"><h2 id="keep">Keep</h2></article>',
      ).replace(
        GRAPH,
        JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ name: 'untyped' }] }),
      ),
    );
    expect(problems(files(text))).toEqual([
      '/: JSON-LD is not a schema.org @graph',
      '/help/offline/: a JSON-LD node has no @type',
    ]);
  });

  it('fails a page with no JSON-LD, no title, and a second page with the same description', () => {
    const text = good();
    text.set(
      'help/offline/index.html',
      html(
        '/help/offline/',
        '<article data-source="docs/guide/11-offline.md"><h2 id="keep">Keep</h2></article>',
      )
        .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/u, '')
        .replace('<title>Page /help/offline/</title>', '<title></title>')
        .replace('A description of /help/offline/', 'A description of /'),
    );
    const found = problems(files(text));
    expect(found).toContain('/help/offline/: no title');
    expect(found).toContain('/help/offline/: no JSON-LD');
    expect(found).toContain('/help/offline/ and / share the same description');
  });

  it('fails a same-page anchor that names nothing, and robots or security.txt that say too little', () => {
    const text = good();
    text.set(
      'index.html',
      html('/', '<a href="#nowhere">x</a><img src="/og/home.png" alt="Card">'),
    );
    text.set('robots.txt', 'User-agent: *\nAllow: /\n');
    text.set('.well-known/security.txt', 'Expires: 2000-01-01T00:00:00.000Z\n');
    const found = problems(files(text));
    expect(found).toContain('/: the anchor #nowhere names no element');
    expect(found).toContain('robots.txt does not name the sitemap');
    expect(found).toContain('robots.txt does not allow GPTBot');
    expect(found).toContain('security.txt has no Contact or no future Expires');
  });

  it('fails a sitemap that lists a page that is not one, or carries no dates', () => {
    const text = good();
    text.set(
      'sitemap.xml',
      `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/help/offline/</loc></url><url><loc>${ORIGIN}/gone/</loc></url></urlset>`,
    );
    expect(problems(files(text))).toEqual([
      `sitemap.xml lists ${ORIGIN}/gone/, which is not an indexable page`,
      'sitemap.xml carries no lastmod dates',
    ]);
  });

  it('fails a keyword cluster page that carries none of its terms', () => {
    const text = good();
    text.set(
      'features/racks-and-elevations/index.html',
      html('/features/racks-and-elevations/', ''),
    );
    expect(checkSite(files(text))).toContain(
      'keyword cluster "Racks and patch panels": /features/racks-and-elevations/ carries none of its terms',
    );
  });
});

describe('the address helpers', () => {
  it('map dist files to addresses and addresses to dist files', () => {
    expect(pathOfFile('index.html')).toBe('/');
    expect(pathOfFile('help/offline/index.html')).toBe('/help/offline/');
    expect(pathOfFile('404.html')).toBe('/404.html');
    expect(fileOfAddress('https://cablefolio.com/pricing/#faq')).toEqual({
      file: 'pricing/index.html',
      fragment: 'faq',
    });
    expect(fileOfAddress('/llms.txt')).toEqual({ file: 'llms.txt', fragment: '' });
    expect(fileOfAddress('mailto:support@cablefolio.com')).toBeNull();
    expect(fileOfAddress('//evil.test/x')).toBeNull();
  });
});

describe('checkPricing', () => {
  // The site's published matrix against the Worker's own PLAN_TIERS
  // (wrangler.jsonc), compared by shared/plan-matrix.ts planMatrixDifferences.
  const { tiers } = readPlanConfig();

  // Each check compares the joined words, so a failure says the difference itself.
  it('finds nothing when the pricing page says what PLAN_TIERS enforces', () => {
    expect(checkPricing(tiers).join('\n')).toBe('');
  });

  it('names every difference: a capped paid plan, a feature, and the trial', () => {
    const capped = { ...tiers, starter: { ...tiers.starter, seats: 3 } };
    expect(checkPricing(capped).join('\n')).toBe(
      'pricing: Starter staffSeats: published null, PLAN_TIERS 3',
    );
    const withoutMcp = {
      ...tiers,
      pro: { ...tiers.pro, features: tiers.pro.features.filter((name) => name !== 'mcp_server') },
    };
    expect(checkPricing(withoutMcp).join('\n')).toMatch(
      /^pricing: Pro features: published \[.*"mcp_server".*\], PLAN_TIERS \[(?!.*mcp_server).*\]$/u,
    );
    const trial = { ...tiers, pro: { ...tiers.pro, trialSeats: 3 } };
    expect(checkPricing(trial).join('\n')).toBe(
      'pricing: the trial: published 5 staff seats, PLAN_TIERS 3',
    );
  });
});

describe('checkOpening', () => {
  it('asks for nothing while sign-up is closed', () => {
    expect(checkOpening({ ...SITE, signupOpen: false })).toEqual([]);
  });

  it('refuses to open sign-up until the terms name a law and an address', () => {
    const unnamed = { state: null, postalAddress: null };
    expect(checkOpening({ ...SITE, signupOpen: true, legal: unnamed })).toEqual([
      'config: signupOpen is on, but legal.state is not set: the terms name no law',
      'config: signupOpen is on, but legal.postalAddress is not set: the terms give no address',
    ]);
    const named = { state: 'Ohio', postalAddress: '1 Example Street, Columbus, OH 43004' };
    expect(checkOpening({ ...SITE, signupOpen: true, legal: named })).toEqual([]);
  });
});
