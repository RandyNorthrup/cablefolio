// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { SOURCE_URL } from '../../shared/constants.ts';
import { formatLongDay } from '../../shared/date-format.ts';
import { type ChangelogRelease } from '../../shared/documents.ts';
import { APP_VERSION } from '../../shared/version.ts';
import { useServerHealth } from '../api/health.ts';
import { APP_NAME } from '../app-name.ts';
import { DocumentBody } from '../components/ArticleBody.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { Landing } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import styles from './DocsPages.module.css';

// About the app, and what is new in it: the release this browser is running,
// whether the server runs the same one, and the latest releases of the
// changelog, converted from CHANGELOG.md when the app was built
// (scripts/vite-markdown.ts), so the notes always match the code they ship
// with. A release's `###` sections sit under its own heading.

// The latest releases, converted at build time by scripts/vite-markdown.ts;
// a glob, so the import is typed without a module declaration for Markdown.
const CHANGELOG = import.meta.glob<{ readonly releases: readonly ChangelogRelease[] }>(
  '../../CHANGELOG.md',
  { query: '?releases', import: 'default', eager: true },
);
const [BUNDLED] = Object.values(CHANGELOG);
if (BUNDLED === undefined) {
  throw new Error('CHANGELOG.md was not bundled');
}
const RELEASES: readonly ChangelogRelease[] = BUNDLED.releases;

/** Everybody else's code in the app, and its licenses (scripts/third-party-notices.ts). */
const NOTICES_PATH = '/third-party-notices.txt';

/** A release's sections (`###`) sit under the release's own heading (h3): h4 rather than h3. */
const RELEASE_HEADING_OFFSET = 1;

/** "17 September 2026" from the changelog's "2026-09-17". */
function releaseDay(date: string): string {
  return formatLongDay(date);
}

/** What the server says about its release, beside the app's own; nothing when it cannot be asked. */
function ServerVersion() {
  const health = useServerHealth();
  if (health.data === undefined) {
    return health.isPending ? <Landing /> : null;
  }
  return health.data.version === APP_VERSION ? (
    <p className={styles['summary']}>{t('about_page.the_server_runs_the_same')}</p>
  ) : (
    <p className={styles['summary']} role="status">
      {t('about_page.the_server_now_runs_release')} {health.data.version}
      {t('about_page.reload_the_page_to_get')}
    </p>
  );
}

export function AboutPage() {
  useDocumentTitle('About');
  const [latest] = RELEASES;
  return (
    <>
      <PageHeader
        title={
          <>
            {t('service_request_form.about')} {APP_NAME}
          </>
        }
        lead={
          <>
            {APP_NAME} {t('about_page.maps_client_network_installs_properties')}
          </>
        }
      />
      <PageLayout
        noRail
        asideFirst
        aside={
          <Section title={t('about_page.this_release')}>
            <div className={styles['facts']}>
              <p className={styles['version']}>
                {t('rack_reservations.release')} <strong>{APP_VERSION}</strong>
                {latest?.version === APP_VERSION ? `, ${releaseDay(latest.date)}` : ''}
              </p>
              <ServerVersion />
              <p className={styles['summary']}>
                {t('about_page.new_to_it_start_with')}{' '}
                <Link className={styles['prose-link']} href="/help">
                  {t('about_page.user_guide')}
                </Link>
                {t('about_page.how_it_is_built_for')}{' '}
                <Link className={styles['prose-link']} href="/accessibility">
                  {t('about_page.accessibility_statement')}
                </Link>
                {t('about_page.and_what_it_records_about')}{' '}
                <Link className={styles['prose-link']} href="/privacy">
                  {t('about_page.privacy_notice')}
                </Link>
                .
              </p>
              {/* The license's own condition (AGPL-3.0, section 13): whoever uses the
            app over a network is offered the source it runs from. */}
              <p className={styles['summary']}>
                {t('about_page.free_software')}{' '}
                <a className={styles['prose-link']} href={SOURCE_URL} rel="noopener noreferrer">
                  {t('about_page.source_code')}
                </a>
                {t('about_page.the_notices_of_the_software')}{' '}
                <a className={styles['prose-link']} href={NOTICES_PATH}>
                  {t('about_page.third_party_software')}
                </a>
                .
              </p>
            </div>
          </Section>
        }
      >
        <Section title={t('about_page.what_s_new')}>
          {RELEASES.map((release) => (
            <article
              key={release.version}
              className={styles['release']}
              aria-labelledby={`release-${release.version}`}
            >
              <h3 id={`release-${release.version}`} className={styles['release-title']}>
                {release.version}
                <span className={styles['release-date']}>{releaseDay(release.date)}</span>
              </h3>
              <DocumentBody blocks={release.blocks} headingOffset={RELEASE_HEADING_OFFSET} />
            </article>
          ))}
        </Section>
      </PageLayout>
    </>
  );
}
