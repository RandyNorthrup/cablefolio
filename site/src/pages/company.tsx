// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readTermsConfig } from '../../../scripts/vite-app-name.ts';
import { releasesFromChangelog } from '../../../shared/documents.ts';
import { Icon } from '../../../src/components/Icon.tsx';
import { SITE } from '../../config.ts';
import { CHANGELOG_RELEASES_ON_SITE } from '../../constants.ts';
import { ABOUT, SECURITY } from '../../content/pages.ts';
import { fillSiteDocument, readDocument, type SiteDocument } from '../documents.ts';
import { blocksMarkdown } from '../markdown.ts';
import { NOT_FOUND_PATH, SITE_FILES } from '../paths.ts';
import { Blocks } from '../render/blocks.tsx';
import {
  ClosingCta,
  CopySections,
  OnThisPage,
  PageHeader,
  RelatedLinks,
} from '../render/parts.tsx';
import { heading, linkList, sectionsMarkdown, twin } from '../twin.ts';
import type { ArticleBlock } from '../../../shared/article-body.ts';
import type { BuildContext } from '../context.ts';
import type { PageDraft } from '../model.ts';

// The company pages: about, security, the changelog, the legal pages, and
// the 404 page. The privacy policy and the accessibility statement each
// open with the website's own part (site/content/legal) and then carry the
// app's own notice from docs/ — the same file the app shows — so neither is
// written twice.

const BRAND = ' | Cablefolio';
export const CHANGELOG_FILE = 'CHANGELOG.md';
const LEGAL_DIR = 'site/content/legal';
/** Where a legal page's {{SITE_OWNER}} comes from: a new name there is a change to the page. */
const SITE_CONFIG_FILE = 'site/config.ts';
const OWNER_PLACEHOLDER = '{{SITE_OWNER}}';
/** The version of the terms that the hosted app asks organizations to accept. */
const TERMS_VERSION = readTermsConfig().version;
const APP_PRIVACY = 'docs/privacy.md';
const APP_ACCESSIBILITY = 'docs/accessibility.md';

export function aboutPage(context: BuildContext): PageDraft {
  return {
    path: '/about/',
    title: `${ABOUT.title}: why it exists and how it is built${BRAND}`,
    name: 'About',
    description: ABOUT.description,
    group: 'Company',
    kicker: 'About',
    crumbs: [],
    sources: ['site/content/pages.ts'],
    indexable: true,
    jsonLd: [],
    body: (resolve) => (
      <>
        <PageHeader kicker="About" title={ABOUT.title} lead={ABOUT.lead} />
        <div className="container prose-layout">
          <article className="prose">
            <CopySections sections={ABOUT.sections} resolve={resolve} />
          </article>
          <aside className="aside">
            <RelatedLinks
              title="Read next"
              links={[
                { href: '/security/', label: 'Security at Cablefolio' },
                { href: '/features/', label: 'Features' },
                { href: SITE.sourceUrl, label: 'Source code on GitHub' },
                { href: '/changelog/', label: 'Changelog' },
              ]}
            />
          </aside>
        </div>
        <ClosingCta cta={context.cta} title="Come and try it." />
      </>
    ),
    markdown: (resolve) =>
      twin([heading(1, ABOUT.title), `> ${ABOUT.lead}`, sectionsMarkdown(ABOUT.sections, resolve)]),
  };
}

export function securityPage(context: BuildContext): PageDraft {
  return {
    path: '/security/',
    title: `${SECURITY.title}: how your data is protected${BRAND}`,
    name: 'Security',
    description: SECURITY.description,
    group: 'Company',
    kicker: 'Security',
    crumbs: [],
    sources: ['site/content/pages.ts'],
    indexable: true,
    jsonLd: [],
    body: (resolve) => (
      <>
        <PageHeader kicker="Security" title={SECURITY.title} lead={SECURITY.lead} />
        <div className="container prose-layout">
          <article className="prose">
            <CopySections sections={SECURITY.sections} resolve={resolve} />
          </article>
          <aside className="aside">
            <RelatedLinks
              title="Related"
              links={[
                { href: '/features/security/', label: 'Security features' },
                { href: '/privacy/', label: 'Privacy policy' },
                { href: '/help/accounts-and-security/', label: 'Accounts and security guide' },
              ]}
            />
          </aside>
        </div>
        <ClosingCta cta={context.cta} title="Questions about security? Ask us." />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, SECURITY.title),
        `> ${SECURITY.lead}`,
        sectionsMarkdown(SECURITY.sections, resolve),
      ]),
  };
}

// --- The changelog -----------------------------------------------------------

/** A release's notes without its "Deployed" record: an operations log, not something a reader needs. */
export function publicBlocks(blocks: readonly ArticleBlock[]): ArticleBlock[] {
  const kept: ArticleBlock[] = [];
  let skipping = false;
  for (const block of blocks) {
    if (block.kind === 'heading') {
      skipping = block.spans.some(
        (span) => span.kind === 'text' && span.text.trim() === 'Deployed',
      );
    }
    if (!skipping) {
      kept.push(block);
    }
  }
  return kept;
}

export interface Release {
  readonly version: string;
  readonly date: string;
  /** The heading's anchor on /changelog/. */
  readonly anchor: string;
  readonly blocks: readonly ArticleBlock[];
}

/** The latest released versions, newest first, with their public notes. */
export function readReleases(source: string): Release[] {
  return releasesFromChangelog(fillSiteDocument(source), CHANGELOG_RELEASES_ON_SITE).map(
    (release) => ({
      version: release.version,
      date: release.date,
      anchor: `v${release.version.replaceAll('.', '-')}`,
      blocks: publicBlocks(release.blocks),
    }),
  );
}

export function changelogPage(context: BuildContext): PageDraft {
  const releases = readReleases(context.read(CHANGELOG_FILE));
  return {
    path: '/changelog/',
    title: `Changelog: what is new in Cablefolio${BRAND}`,
    name: 'Changelog',
    description:
      'What changed in each Cablefolio release: new features, improvements, and fixes, newest first, with RSS and Atom feeds.',
    group: 'Product',
    kicker: 'Changelog',
    crumbs: [],
    sources: [CHANGELOG_FILE],
    indexable: true,
    jsonLd: [],
    body: (resolve) => (
      <>
        <PageHeader
          kicker="Changelog"
          title="What is new in Cablefolio"
          lead={`Every release, newest first: the latest ${String(releases.length)} are here.`}
        >
          <p className="feeds">
            <Icon name="activity" size="1rem" /> Follow along: <a href={SITE_FILES.rss}>RSS</a> or{' '}
            <a href={SITE_FILES.atom}>Atom</a>
          </p>
        </PageHeader>
        <div className="container prose-layout">
          <article className="prose changelog">
            {releases.map((release) => (
              <section key={release.version} className="release" aria-labelledby={release.anchor}>
                <h2 id={release.anchor}>
                  {release.version} <time dateTime={release.date}>{release.date}</time>
                </h2>
                <Blocks
                  blocks={release.blocks}
                  resolve={resolve}
                  anchorPrefix={`${release.anchor}-`}
                />
              </section>
            ))}
          </article>
          <aside className="aside">
            <OnThisPage
              sections={releases.map(({ anchor, version }) => ({ slug: anchor, title: version }))}
            />
          </aside>
        </div>
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, 'Cablefolio changelog'),
        ...releases.map(
          (release) =>
            `${heading(2, `${release.version} — ${release.date}`)}\n\n${blocksMarkdown(release.blocks, resolve)}`,
        ),
      ]),
  };
}

// --- Legal -------------------------------------------------------------------

interface LegalSpec {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  /** Whether it is about the hosted service, and so applies only once that is open. */
  readonly hosted: boolean;
  /**
   * Whether an organization accepts it (the app's TERMS setting): it then has a
   * version, the day the app asks for, in place of the day its text last changed.
   */
  readonly accepted?: true;
  /** The app's own notice, appended under its own heading. */
  readonly app?: { readonly file: string; readonly heading: string };
}

const LEGAL: readonly LegalSpec[] = [
  {
    slug: 'privacy',
    name: 'Privacy policy',
    description:
      'What the Cablefolio website and app collect, why, how long it is kept, and who handles it: no cookies on the website, analytics without cookies, and the services that handle your data.',
    hosted: false,
    app: { file: APP_PRIVACY, heading: 'In the Cablefolio app' },
  },
  {
    slug: 'terms',
    name: 'Terms of service',
    description:
      'The terms for using Cablefolio: accounts, plans and the free trial, your data, acceptable use, and ending the agreement.',
    hosted: true,
    accepted: true,
  },
  {
    slug: 'acceptable-use',
    name: 'Acceptable use policy',
    description:
      'What Cablefolio may not be used for: documenting only what you are allowed to, keeping it lawful, and not abusing the service.',
    hosted: true,
  },
  {
    slug: 'dpa',
    name: 'Data processing agreement',
    description:
      'Data processing agreement for the hosted Cablefolio service: roles, security safeguards, envelope encryption, subprocessors, breach notification, export, and deletion.',
    hosted: true,
    accepted: true,
  },
  {
    slug: 'subprocessors',
    name: 'Subprocessors',
    description:
      'Third-party service providers that operate Cablefolio infrastructure, billing, optional single sign-on, mapping, and transactional email.',
    hosted: true,
  },
  {
    slug: 'cookies',
    name: 'Cookie notice',
    description:
      'Strictly necessary authentication cookies set by Cablefolio and what is kept on your device. There are no advertising, analytics, or tracking cookies.',
    hosted: false,
  },
  {
    slug: 'accessibility',
    name: 'Accessibility statement',
    description:
      'Accessibility in Cablefolio: WCAG 2.2 AA is the aim for this website and the app. How that is checked, the known gaps, and how to report a barrier.',
    hosted: false,
    app: { file: APP_ACCESSIBILITY, heading: 'The Cablefolio app' },
  },
];

/** The anchor of the app's own notice, below the website's part of the page. */
const APP_NOTICE_ID = 'app-notice';

const NOT_IN_FORCE = 'Not in force yet.';
const NOT_IN_FORCE_WHY =
  'The hosted Cablefolio service is not open. This page applies from the day it opens, and may change before then.';

/** Said at the top of a page about the hosted service until that service is open. */
function NotInForceNote() {
  return (
    <p className="draft-note" role="note">
      <strong>{NOT_IN_FORCE}</strong> {NOT_IN_FORCE_WHY}
    </p>
  );
}

function legalPage(context: BuildContext, spec: LegalSpec): PageDraft {
  const file = `${LEGAL_DIR}/${spec.slug}.md`;
  const source = context.read(file);
  const own = readDocument(file, source);
  const app: SiteDocument | null =
    spec.app === undefined ? null : readDocument(spec.app.file, context.read(spec.app.file));
  const sources = [
    file,
    ...(source.includes(OWNER_PLACEHOLDER) ? [SITE_CONFIG_FILE] : []),
    ...(spec.app === undefined ? [] : [spec.app.file]),
  ];
  const [dated, date] =
    spec.accepted === true
      ? ['Version of', TERMS_VERSION]
      : ['Last updated', context.lastmod(sources)];
  const pending = spec.hosted && context.waitlist;
  return {
    path: `/${spec.slug}/`,
    title: `${own.title}${BRAND}`,
    name: spec.name,
    description: spec.description,
    group: 'Legal',
    kicker: 'Legal',
    crumbs: [],
    sources,
    indexable: true,
    jsonLd: [],
    body: (resolve) => (
      <>
        <PageHeader kicker="Legal" title={own.title} lead={own.summary}>
          <p className="updated">
            {dated} <time dateTime={date}>{date}</time>
          </p>
        </PageHeader>
        <div className="container prose-layout">
          <article className="prose legal">
            {pending ? <NotInForceNote /> : null}
            <Blocks blocks={own.blocks.slice(1)} resolve={resolve} />
            {app === null || spec.app === undefined ? null : (
              <section className="app-notice" aria-labelledby={APP_NOTICE_ID}>
                <h2 id={APP_NOTICE_ID}>{spec.app.heading}</h2>
                <p className="kicker">{app.title}</p>
                <Blocks blocks={app.blocks} resolve={resolve} offset={1} anchorPrefix="app-" />
              </section>
            )}
          </article>
          <aside className="aside">
            <OnThisPage
              sections={[
                ...own.sections,
                ...(spec.app === undefined
                  ? []
                  : [{ slug: APP_NOTICE_ID, title: spec.app.heading }]),
              ]}
            />
          </aside>
        </div>
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, own.title),
        pending ? `> **${NOT_IN_FORCE}** ${NOT_IN_FORCE_WHY}` : null,
        `${dated} ${date}.`,
        blocksMarkdown(own.blocks, resolve),
        app === null || spec.app === undefined
          ? null
          : `${heading(2, spec.app.heading)}\n\n${blocksMarkdown(app.blocks, resolve, 1)}`,
      ]),
  };
}

export function legalPages(context: BuildContext): PageDraft[] {
  return LEGAL.map((spec) => legalPage(context, spec));
}

// --- 404 ---------------------------------------------------------------------

export function notFoundPage(): PageDraft {
  const links = [
    { href: '/', label: 'Home' },
    { href: '/features/', label: 'Features' },
    { href: '/pricing/', label: 'Pricing' },
    { href: '/help/', label: 'Help center' },
    { href: '/support/', label: 'Contact support' },
  ];
  return {
    path: NOT_FOUND_PATH,
    title: `Page not found${BRAND}`,
    name: 'Page not found',
    description:
      'The page you asked for is not on cablefolio.com. Search the help center or start from the home page.',
    group: 'Company',
    kicker: 'Not found',
    crumbs: [],
    sources: ['site/src/pages/company.tsx'],
    indexable: false,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="404"
          title="That page is not here"
          lead="The address may be mistyped, or the page may have moved. Search the help center, or start from one of these."
        />
        <div className="container section">
          <form
            className="search-form"
            action="/help/search/"
            method="get"
            role="search"
            aria-label="Search the help center"
          >
            <label htmlFor="not-found-search">Search the help center</label>
            <div className="search-row">
              <input id="not-found-search" name="q" type="search" autoComplete="off" />
              <button type="submit" className="button button-primary">
                Search
              </button>
            </div>
          </form>
          <RelatedLinks title="Popular pages" links={links} />
        </div>
      </>
    ),
    markdown: () => twin([heading(1, 'Page not found'), linkList(links)]),
  };
}
