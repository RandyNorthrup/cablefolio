// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTermsConfig } from '../../scripts/vite-app-name.ts';
import { SITE, type SiteConfig } from '../config.ts';
import { GUIDE_DIR, HELP_DIR, KB_CATEGORIES } from '../content/kb.ts';
import { PLAN_FEATURES, PLANS } from '../content/plans.ts';
import { primaryCta } from './cta.ts';
import { loadArticles } from './kb.ts';
import { buildSite, finishPages, type SiteInputs } from './site.tsx';

// The whole site rendered from the repository as the build renders it, with
// every screenshot present and fixed dates: what each page carries, and the
// two launch states of the one call-to-action switch.

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const list = (dir: string) => readdirSync(path.join(ROOT, dir));

function inputs(config: SiteConfig = SITE): SiteInputs {
  return {
    read,
    list,
    lastmod: () => '2026-11-13',
    screens: { has: () => true },
    assets: { script: '/assets/site-test.js', style: '/assets/style-test.css' },
    now: new Date('2026-11-13T12:00:00Z'),
    config,
  };
}

const site = buildSite(inputs());
const file = (name: string) => site.files.find((each) => each.path === name)?.body ?? '';
/** The files whose text matches a pattern, by path. */
const offenders = (pattern: RegExp) =>
  site.files.filter((each) => pattern.test(each.body)).map((each) => each.path);

describe('the built site', () => {
  it('writes every page, a twin for each indexable one, and the machine-readable files', () => {
    const paths = site.pages.map((page) => page.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const page of site.pages) {
      const html = file(page.path === '/404.html' ? '404.html' : `${page.path.slice(1)}index.html`);
      expect(html.startsWith('<!doctype html><html lang="en"><head><meta charset="utf-8">')).toBe(
        true,
      );
      expect(html).toContain('<a class="skip-link" href="#main">Skip to content</a>');
      expect(html).toContain('<main id="main" tabindex="-1">');
    }
    const machineFiles = [
      'sitemap.xml',
      'robots.txt',
      'llms.txt',
      'llms-full.txt',
      '.well-known/security.txt',
      'humans.txt',
      'changelog/feed.xml',
      'changelog/atom.xml',
      'help/search-index.json',
    ];
    expect(machineFiles.filter((name) => file(name) === '')).toEqual([]);
    expect(site.files.filter((each) => each.path.endsWith('.md'))).toHaveLength(
      site.pages.filter((page) => page.indexable).length,
    );
  });

  it('dates a legal page by the change of the name in it as well as of its own text', () => {
    const { files } = buildSite({
      ...inputs(),
      lastmod: (sources) => (sources.includes('site/config.ts') ? '2026-11-20' : '2026-11-13'),
    });
    const updated = (slug: string) =>
      /Last updated <time dateTime="(?<date>[^"]+)"/iu.exec(
        files.find((each) => each.path === `${slug}/index.html`)?.body ?? '',
      )?.groups?.['date'];
    expect(['privacy', 'cookies'].map((slug) => updated(slug))).toEqual([
      '2026-11-20',
      '2026-11-13',
    ]);
  });

  it('dates the terms an organization accepts by the version its app asks for', () => {
    const { version } = readTermsConfig();
    for (const slug of ['terms', 'dpa']) {
      expect(file(`${slug}/index.html`)).toContain(
        `Version of <time dateTime="${version}">${version}</time>`,
      );
      expect(file(`${slug}/index.html`)).not.toContain('Last updated');
      expect(file(`${slug}.md`)).toContain(`Version of ${version}.`);
    }
  });

  it('makes a help article of every guide and help file, in a category, sourced from that file', () => {
    const articles = loadArticles(read, list);
    const sources = [GUIDE_DIR, HELP_DIR].flatMap((dir) =>
      list(dir)
        .filter((name) => name.endsWith('.md'))
        .map((name) => `${dir}/${name}`),
    );
    expect(articles.map((article) => article.file).toSorted()).toEqual(sources.toSorted());
    expect(articles.every((article) => KB_CATEGORIES.includes(article.category))).toBe(true);
    const offline = file('help/offline/index.html');
    expect(offline).toContain('data-source="docs/guide/11-offline.md"');
    expect(offline).toContain('"@type":"TechArticle"');
    expect(offline).toContain('"@type":"HowTo"');
    expect(offline).toContain('"@type":"BreadcrumbList"');
    expect(offline).toContain('data-helpful="/help/offline/"');
    expect(offline).toContain('href="/support/"');
  });

  it('says Cablefolio and never the former name or an unfilled placeholder, in any file', () => {
    expect(offenders(/Project\s+Map/u)).toEqual([]);
    expect(offenders(/\{\{[A-Z][A-Z0-9_]*\}\}/u)).toEqual([]);
  });

  it('carries the pricing matrix, both billing periods, and every plan as an offer', () => {
    const pricing = file('pricing/index.html');
    for (const row of PLAN_FEATURES) {
      expect(pricing).toContain(row.features);
    }
    for (const plan of PLANS) {
      expect(pricing).toContain(`${String(plan.storageGbPerSeat)} GB per seat, pooled`);
      expect(pricing).toContain(`<span class="price-amount">$${String(plan.monthly)}</span>`);
      expect(pricing).toContain(`<span class="price-amount">$${String(plan.annual)}</span>`);
      expect(pricing).toContain(
        `"name":"Cablefolio ${plan.name}","price":"${String(plan.monthly)}"`,
      );
    }
    expect(pricing).toContain('id="billing-annual" name="billing" value="annual"');
    expect(pricing).toContain('"@type":"AggregateOffer"');
    expect(offenders(/announced at launch/u)).toEqual([]);
  });

  it('gives the home page the Organization, WebSite search, SoftwareApplication, and FAQPage data', () => {
    const home = file('index.html');
    const graph =
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/u.exec(home)?.[1] ?? '';
    const types = (JSON.parse(graph) as { '@graph': { '@type': string }[] })['@graph'].map(
      (node) => node['@type'],
    );
    expect(types).toEqual(['Organization', 'WebSite', 'WebPage', 'SoftwareApplication', 'FAQPage']);
    expect(graph).toContain(
      '"urlTemplate":"https://cablefolio.com/help/search/?q={search_term_string}"',
    );
    expect(home).toContain('<link rel="canonical" href="https://cablefolio.com/">');
    expect(home).toContain('<link rel="alternate" href="/index.md" type="text/markdown">');
    expect(home).toContain(
      '<meta property="og:image" content="https://cablefolio.com/og/home.png">',
    );
  });

  it('keeps the not-found page and the search page out of the index', () => {
    expect(file('404.html')).toContain('<meta name="robots" content="noindex, follow">');
    expect(file('help/search/index.html')).toContain(
      '<meta name="robots" content="noindex, follow">',
    );
    expect(file('sitemap.xml')).not.toContain('404');
  });

  it('says on the hosted service’s legal pages that they are not in force until it opens', () => {
    const open = buildSite(inputs({ ...SITE, signupOpen: true }));
    for (const slug of ['terms', 'acceptable-use', 'dpa', 'subprocessors']) {
      expect(file(`${slug}/index.html`)).toContain('Not in force yet.');
      expect(file(`${slug}.md`)).toContain('Not in force yet.');
      expect(open.files.find((each) => each.path === `${slug}/index.html`)?.body).not.toContain(
        'Not in force yet.',
      );
      expect(file(`${slug}/index.html`)).toContain(
        '<meta name="robots" content="index, follow, max-image-preview:large">',
      );
    }
    expect(file('privacy/index.html')).not.toContain('Not in force yet.');
    // Nobody but us has read them, and no page may suggest otherwise.
    expect(
      offenders(/legal review|legal counsel|reviewed by (?:a|our) (?:lawyer|attorney)/iu),
    ).toEqual([]);
    for (const processor of ['Cloudflare', 'Stripe', 'Google', 'Microsoft', 'Mapbox']) {
      expect(file('privacy/index.html')).toContain(processor);
      expect(file('subprocessors/index.html')).toContain(processor);
    }
    for (const cookie of ['pm_session', 'pm_mfa', 'pm_oidc']) {
      expect(file('cookies/index.html')).toContain(cookie);
    }
  });

  it('refuses two pages at one address and a page address without its trailing slash', () => {
    const draft = site.pages[1];
    if (draft === undefined) {
      throw new Error('no page');
    }
    const asDraft = { ...draft, body: () => null, markdown: () => '' };
    expect(() => finishPages([asDraft, asDraft])).toThrow(/share the address/u);
    expect(() => finishPages([{ ...asDraft, path: '/features' }])).toThrow(/not a page address/u);
  });
});

describe('the one call-to-action switch', () => {
  it('while sign-up is closed, every primary action is "Join early access" and leads to the waitlist', () => {
    expect(primaryCta()).toMatchObject({ label: 'Join early access', href: '/early-access/' });
    expect(file('index.html')).toContain('href="/early-access/">Join early access</a>');
    expect(file('index.html')).not.toContain('Start free trial');
    expect(site.pages.some((page) => page.path === '/early-access/')).toBe(true);
  });

  it('once open, every one reads "Start free trial", the waitlist is gone, and no link points at it', () => {
    const open = buildSite(inputs({ ...SITE, signupOpen: true }));
    const html = open.files.filter((each) => each.path.endsWith('.html'));
    expect(open.pages.some((page) => page.path === '/early-access/')).toBe(false);
    const containing = (text: string) =>
      html.filter((each) => each.body.includes(text)).map((each) => each.path);
    expect(containing('Join early access')).toEqual([]);
    expect(containing('href="/early-access/"')).toEqual([]);
    const home = html.find((each) => each.path === 'index.html')?.body ?? '';
    expect(home).toContain(`href="${SITE.trialUrl}">Start free trial</a>`);
    expect(home).toContain(`href="${SITE.appOrigin}">Sign in</a>`);
  });
});
