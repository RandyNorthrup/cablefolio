// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { APP_NAME } from '../app-name.ts';
import { DocumentBody } from '../components/ArticleBody.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Toolbar, ToolbarSearch } from '../components/Toolbar.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t, useLocale } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './DocsPages.module.css';
import { guideForLocale, type GuidePage, searchGuide } from './guide.ts';

// The user guide in the app, at /help and /help/<page>. The index lists every
// page with what it covers and finds a task by its words; a page reads as one
// document with "On this page" beside it on a wide screen, and the next and
// previous pages at its foot. A link to a section
// (/help/offline#what-needs-a-connection) opens the page at that heading.

/** A section's anchor as headingSlug makes it; anything else in the address is ignored. */
const SECTION_ID = /^[a-z0-9-]+$/u;

function guideHref(page: GuidePage, section?: string): string {
  return section === undefined ? `/help/${page.slug}` : `/help/${page.slug}#${section}`;
}

function HelpIndex({ pages }: { readonly pages: readonly GuidePage[] }) {
  useDocumentTitle('User guide');
  const [query, setQuery] = useState('');
  const found = searchGuide(query, pages);
  return (
    <>
      <PageHeader
        title={t('help_page.user_guide')}
        lead={
          <>
            {t('help_page.how_to_get_things_done')} {APP_NAME}
            {t('help_page.a_task_at_a_time')}
          </>
        }
      />
      <Toolbar label={t('help_page.guide_toolbar')}>
        <ToolbarSearch label={t('help_page.find_in_the_guide')} value={query} onChange={setQuery} />
      </Toolbar>
      {found.length === 0 ? (
        <p className={surfaces['empty']}>
          <Icon name="search" />
          {t('help_page.nothing_in_the_guide_matches')}
          {query.trim()}
          {t('help_page.try_fewer_or_other_words')}
        </p>
      ) : (
        <ul className={styles['pages']} aria-label={t('help_page.guide_pages')}>
          {found.map((page) => (
            <li key={page.slug} className={surfaces['card']}>
              <h2 className={styles['page-name']}>
                <Link className={styles['page-link']} href={guideHref(page)}>
                  {page.title}
                </Link>
              </h2>
              <p className={styles['summary']}>{page.summary}</p>
              {page.sections.length === 0 || query.trim() === '' ? null : (
                <ul className={styles['sections']} aria-label={`Matching sections: ${page.title}`}>
                  {page.sections.map((section) => (
                    <li key={section.slug}>
                      <Link className={styles['section-link']} href={guideHref(page, section.slug)}>
                        {section.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Beside a page on a wide screen, under it on a phone: its sections, then the whole guide. */
function GuideAside({
  page,
  pages,
}: {
  readonly page: GuidePage;
  readonly pages: readonly GuidePage[];
}) {
  return (
    <>
      {page.sections.length === 0 ? null : (
        <nav className={styles['aside-block']} aria-label={t('help_page.on_this_page')}>
          <h2 className={styles['aside-title']}>{t('help_page.on_this_page')}</h2>
          <ul className={styles['aside-list']}>
            {page.sections.map((section) => (
              <li key={section.slug}>
                <a className={styles['section-link']} href={`#${section.slug}`}>
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <nav className={styles['aside-block']} aria-label={t('help_page.guide_pages')}>
        <h2 className={styles['aside-title']}>{t('help_page.the_guide')}</h2>
        <ul className={styles['aside-list']}>
          {pages.map((each) => (
            <li key={each.slug}>
              <Link
                className={styles['section-link']}
                href={guideHref(each)}
                aria-current={each.slug === page.slug ? 'page' : undefined}
              >
                {each.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

function GuideTopic({
  page,
  pages,
}: {
  readonly page: GuidePage;
  readonly pages: readonly GuidePage[];
}) {
  useDocumentTitle(page.title);
  // A link to a section lands on the page with the section in its address;
  // the browser does not scroll for a page drawn after it arrived, so this does.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (SECTION_ID.test(id)) {
      document.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView();
    }
  }, [page.slug]);
  const at = pages.findIndex((each) => each.slug === page.slug);
  const previous = pages[at - 1];
  const next = pages[at + 1];
  return (
    <PageLayout aside={<GuideAside page={page} pages={pages} />}>
      <PageHeader back={{ href: '/help', label: t('help_page.user_guide') }} title={page.title} />
      <DocumentBody blocks={page.document.blocks} />
      <nav className={styles['pager']} aria-label={t('help_page.next_and_previous_pages')}>
        {previous === undefined ? (
          <span />
        ) : (
          <Link className={styles['pager-link']} href={guideHref(previous)}>
            <Icon name="chevron-left" />
            {previous.title}
          </Link>
        )}
        {next === undefined ? null : (
          <Link className={styles['pager-link']} href={guideHref(next)}>
            {next.title}
            <Icon name="chevron-right" />
          </Link>
        )}
      </nav>
    </PageLayout>
  );
}

function MissingTopic({ slug }: { readonly slug: string }) {
  useDocumentTitle('User guide');
  return (
    <PageHeader
      title={t('help_page.no_such_guide_page')}
      lead={
        <>
          {t('help_page.the_guide_has_no_page')}
          {slug}”.{' '}
          <Link className={styles['prose-link']} href="/help">
            {t('help_page.see_every_guide_page')}
          </Link>
          .
        </>
      }
    />
  );
}

/** The guide's index, or one of its pages. */
export function HelpPage({ slug }: { readonly slug?: string | undefined }) {
  const pages = guideForLocale(useLocale());
  if (slug === undefined) {
    return <HelpIndex pages={pages} />;
  }
  const page = pages.find((each) => each.slug === slug);
  return page === undefined ? (
    <MissingTopic slug={slug} />
  ) : (
    <GuideTopic page={page} pages={pages} />
  );
}
