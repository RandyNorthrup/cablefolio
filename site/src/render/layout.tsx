// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { renderToStaticMarkup } from 'react-dom/server';
import { Icon } from '../../../src/components/Icon.tsx';
import { SITE } from '../../config.ts';
import { SITE_NAME } from '../../constants.ts';
import { COMPARISONS } from '../../content/comparisons.ts';
import { TAGLINE } from '../../content/pages.ts';
import { SOLUTIONS } from '../../content/solutions.ts';
import { SITE_FILES } from '../paths.ts';
import { type HeadAssets, renderHead } from './head.ts';
import type { CallToAction } from '../cta.ts';
import type { Crumb, JsonLd, Page } from '../model.ts';

// The frame every page is drawn in: a skip link, the header with the brand,
// the main navigation, the theme button and the call to action; the
// breadcrumb trail; the page's own <main>; and the footer's site map. The
// whole document is static HTML that reads fully with no script. The script
// only adds the theme button, folds the menu away on a narrow screen, and
// runs the forms and the help search.

const NAV = [
  { href: '/features/', label: 'Features' },
  { href: '/solutions/', label: 'Solutions' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/compare/', label: 'Compare' },
  { href: '/help/', label: 'Help' },
] as const;

/** Whether `path` is the nav entry's page or under it. */
function current(path: string, href: string): boolean {
  return path === href || path.startsWith(href);
}

function Brand() {
  return (
    <a className="brand" href="/">
      <span className="brand-mark" aria-hidden="true">
        <Icon name="layers" size="1.15rem" />
      </span>
      <span className="brand-name">{SITE_NAME}</span>
    </a>
  );
}

/** What the header and footer show from the launch switch: the call to action, and "Sign in" once there are accounts. */
export interface Chrome {
  readonly cta: CallToAction;
  readonly signIn: string | null;
}

function Header({ path, chrome }: { readonly path: string; readonly chrome: Chrome }) {
  const { cta, signIn } = chrome;
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Brand />
        {/* Outside the menu, so it is always in reach, even on a phone with the menu folded. */}
        <button
          type="button"
          className="theme-toggle"
          data-theme-toggle
          hidden
          aria-label="Theme: follow the system"
        >
          <span className="theme-icon theme-icon-system">
            <Icon name="monitor" size="1.1rem" />
          </span>
          <span className="theme-icon theme-icon-light">
            <Icon name="sun" size="1.1rem" />
          </span>
          <span className="theme-icon theme-icon-dark">
            <Icon name="moon" size="1.1rem" />
          </span>
        </button>
        <button
          type="button"
          className="nav-toggle"
          aria-expanded="false"
          aria-controls="site-nav"
          hidden
        >
          <Icon name="list" size="1.25rem" />
          <span>Menu</span>
        </button>
        <nav id="site-nav" className="site-nav" aria-label="Main">
          <ul>
            {NAV.map((entry) => (
              <li key={entry.href}>
                <a
                  className="nav-link"
                  href={entry.href}
                  {...(current(path, entry.href) ? { 'aria-current': 'page' as const } : {})}
                >
                  {entry.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="header-actions">
            {signIn === null ? null : (
              <a className="button button-quiet" href={signIn}>
                Sign in
              </a>
            )}
            <a className="button button-primary button-small" href={cta.href}>
              {cta.label}
            </a>
          </div>
        </nav>
      </div>
    </header>
  );
}

function Breadcrumbs({
  crumbs,
  name,
}: {
  readonly crumbs: readonly Crumb[];
  readonly name: string;
}) {
  return (
    <nav className="breadcrumbs container" aria-label="Breadcrumb">
      <ol>
        <li>
          <a href="/">Home</a>
        </li>
        {crumbs.map((crumb) => (
          <li key={crumb.path}>
            <a href={crumb.path}>{crumb.name}</a>
          </li>
        ))}
        <li>
          <span aria-current="page">{name}</span>
        </li>
      </ol>
    </nav>
  );
}

interface FooterColumn {
  readonly title: string;
  readonly links: readonly { readonly href: string; readonly label: string }[];
}

function footerColumns(cta: CallToAction): FooterColumn[] {
  return [
    {
      title: 'Product',
      links: [
        { href: '/features/', label: 'Features' },
        { href: '/pricing/', label: 'Pricing' },
        { href: SITE.selfHostingUrl, label: 'Run it yourself' },
        { href: '/changelog/', label: 'Changelog' },
        { href: cta.href, label: cta.label },
      ],
    },
    {
      title: 'Solutions',
      links: SOLUTIONS.map((solution) => ({
        href: `/solutions/${solution.slug}/`,
        label: solution.name,
      })),
    },
    {
      title: 'Compare',
      links: COMPARISONS.map((comparison) => ({
        href: `/compare/${comparison.slug}/`,
        label: `vs ${comparison.other}`,
      })),
    },
    {
      title: 'Help',
      links: [
        { href: '/help/', label: 'Help center' },
        { href: '/help/getting-started/', label: 'Getting started' },
        { href: '/help/faq/', label: 'FAQ' },
        { href: '/support/', label: 'Contact support' },
      ],
    },
    {
      title: 'Company',
      links: [
        { href: '/about/', label: 'About' },
        { href: SITE.sourceUrl, label: 'Source code' },
        { href: '/security/', label: 'Security' },
        { href: '/accessibility/', label: 'Accessibility' },
      ],
    },
    {
      title: 'Legal',
      links: [
        { href: '/privacy/', label: 'Privacy' },
        { href: '/terms/', label: 'Terms' },
        { href: '/dpa/', label: 'DPA' },
        { href: '/subprocessors/', label: 'Subprocessors' },
        { href: '/cookies/', label: 'Cookies' },
        { href: '/acceptable-use/', label: 'Acceptable use' },
      ],
    },
  ];
}

function Footer({ cta }: { readonly cta: CallToAction }) {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <Brand />
          <p>{TAGLINE}</p>
          <p>
            <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a>
          </p>
        </div>
        <nav className="footer-nav" aria-label="Site map">
          {footerColumns(cta).map((column) => (
            <div key={column.title} className="footer-column">
              <h2>{column.title}</h2>
              <ul>
                {column.links.map((entry) => (
                  <li key={entry.href}>
                    <a href={entry.href}>{entry.label}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="container footer-legal">
        <p>
          © {SITE.copyrightYear} {SITE.owner}. {SITE_NAME} is open source under the AGPL-3.0. It is
          documentation, not monitoring.
        </p>
        <p>
          <a href={SITE_FILES.llms}>llms.txt</a> · <a href={SITE_FILES.sitemap}>Sitemap</a> ·{' '}
          <a href={SITE_FILES.rss}>RSS</a>
        </p>
      </div>
    </footer>
  );
}

function Body({ page, chrome }: { readonly page: Page; readonly chrome: Chrome }) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header path={page.path} chrome={chrome} />
      {page.path === '/' ? null : <Breadcrumbs crumbs={page.crumbs} name={page.name} />}
      <main id="main" tabIndex={-1}>
        {page.body}
      </main>
      <Footer cta={chrome.cta} />
    </>
  );
}

/** A whole page as an HTML document. */
export function renderDocument(
  page: Page,
  graph: readonly JsonLd[],
  assets: HeadAssets,
  chrome: Chrome,
): string {
  const body = renderToStaticMarkup(<Body page={page} chrome={chrome} />);
  return `<!doctype html><html lang="en">${renderHead(page, graph, assets)}<body>${body}</body></html>\n`;
}
