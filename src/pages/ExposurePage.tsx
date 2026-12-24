// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { formatWhen } from '../../shared/date-format.ts';
import { EXPOSURE_KIND_LABELS, type ExposureEntry } from '../../shared/schemas/exposure.ts';
import { shownName, shownNameWithUsername } from '../../shared/schemas/user.ts';
import { exposureCsvPath, useExposureReport } from '../api/users.ts';
import { useManages, useSession } from '../auth/session.ts';
import { CsvDownload } from '../components/CsvDownload.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, sectionHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';

// The credential exposure report of one account, for when it is leaving: every
// stored secret it revealed — a device's credentials, a property's access
// codes, a client vault entry — that has not changed since, each linked to
// where it lives so it can be changed there, newest reveal first. Names only;
// no value is ever on this page. Reached from the account's row on the Accounts
// page and from the audit log's preset; the CSV is an audited export, like the
// audit log's own.

/** Where a secret is changed: the device's page, the property's, or the client's (its vault). */
function hrefOf(entry: ExposureEntry): string {
  switch (entry.kind) {
    case 'credentials': {
      return nodeHref('item', entry.recordId);
    }
    case 'access': {
      return nodeHref('property', entry.recordId);
    }
    case 'vault': {
      return sectionHref('client', entry.path[0]?.id ?? '', 'credentials');
    }
  }
}

/** "Last revealed 3 Mar 2026, 14:03 · 2 times": when, and how often. */
function revealedText(entry: ExposureEntry): string {
  const when = `Last revealed ${formatWhen(entry.revealedAt)}`;
  return entry.reveals === 1 ? when : `${when} · ${String(entry.reveals)} times`;
}

function Entry({ entry }: { readonly entry: ExposureEntry }) {
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          <Link href={hrefOf(entry)}>{entry.name}</Link>
        </p>
        <p className={surfaces['facts']}>
          {EXPOSURE_KIND_LABELS[entry.kind]} · {entry.path.map((place) => place.name).join(' › ')}
        </p>
        <p className={surfaces['facts']}>
          {revealedText(entry)}
          {entry.tracedByName
            ? ' · traced by its name: revealed before reveals named their entry'
            : ''}
        </p>
      </div>
    </li>
  );
}

export function ExposurePage({ id }: { readonly id: string }) {
  const session = useSession();
  const allowed = useManages();
  const plan = usePlanFeature('exposure_reports');
  const report = useExposureReport(id, allowed && plan.included);
  useDocumentTitle(
    report.data === undefined
      ? undefined
      : `Credential exposure · ${shownName(report.data.account)}`,
  );
  if (session.isPending || !allowed) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, reads the credential exposure report."
      />
    );
  }
  if (!plan.included) {
    return (
      <>
        <PageHeader title={t('exposure_page.credential_exposure')} />
        <PlanNote feature="exposure_reports" />
      </>
    );
  }
  return (
    <QueryState
      query={report}
      what="credential exposure report"
      render={({ account, entries }) => (
        <>
          <PageHeader
            back={{ href: '/users', label: t('exposure_page.accounts') }}
            title={
              <>
                {t('exposure_page.credential_exposure_2')} {shownName(account)}
              </>
            }
            lead={
              <>
                {t('exposure_page.every_stored_secret')} {shownNameWithUsername(account)}{' '}
                {t('exposure_page.revealed_that_has_not_changed')}
              </>
            }
          />
          <Section
            title={t('exposure_page.unchanged_since_revealed')}
            count={entries.length}
            actions={
              <CsvDownload
                path={exposureCsvPath(account.id)}
                fallbackName="credential-exposure.csv"
              />
            }
          >
            {entries.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="shield" size="1.5rem" />
                <p>
                  {t('exposure_page.nothing')} {shownName(account)}{' '}
                  {t('exposure_page.revealed_is_still_unchanged_no')}
                </p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('exposure_page.secrets_to_change')}>
                {entries.map((entry) => (
                  <Entry key={`${entry.kind}-${entry.recordId}`} entry={entry} />
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    />
  );
}
