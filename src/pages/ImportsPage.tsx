// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { plural } from '../../shared/plural.ts';
import { BATCH_SOURCE_LABELS, type ImportBatch } from '../../shared/schemas/import-batch.ts';
import { useImportBatches } from '../api/imports.ts';
import { useMayWrite, useSession } from '../auth/session.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ImportsPage.module.css';
import { QueryState } from './query-state.tsx';
import type { AppMessageId } from '../../shared/i18n/locales/en/app.ts';
import type { MigrationKind } from '../import/migration.ts';

// Imports: where another tool's records come in, and every import so far with
// where its rows stand. A device scan or a property's spreadsheet is still
// imported from its room or property; it lands here too, for its review.

interface Start {
  readonly kind: MigrationKind;
  readonly icon: IconName;
  readonly title: AppMessageId;
  readonly text: AppMessageId;
  /** Makes clients of its own, so an account limited to one client cannot start it. */
  readonly accountWide: boolean;
}

const STARTS: readonly Start[] = [
  {
    kind: 'passwords',
    icon: 'key',
    title: 'imports_page.start_passwords',
    text: 'imports_page.start_passwords_text',
    accountWide: false,
  },
  {
    kind: 'itglue',
    icon: 'layers',
    title: 'imports_page.start_itglue',
    text: 'imports_page.start_itglue_text',
    accountWide: true,
  },
  {
    kind: 'hudu',
    icon: 'layers',
    title: 'imports_page.start_hudu',
    text: 'imports_page.start_hudu_text',
    accountWide: true,
  },
  {
    kind: 'netbox',
    icon: 'server',
    title: 'imports_page.start_netbox',
    text: 'imports_page.start_netbox_text',
    accountWide: true,
  },
  {
    kind: 'cloud',
    icon: 'globe',
    title: 'imports_page.start_cloud',
    text: 'imports_page.start_cloud_text',
    accountWide: false,
  },
  {
    kind: 'psa',
    icon: 'file-text',
    title: 'imports_page.start_psa',
    text: 'imports_page.start_psa_text',
    accountWide: true,
  },
];

function BatchRow({ batch }: { readonly batch: ImportBatch }) {
  const { counts } = batch;
  // Rows wait for someone who may decide them; a field seat opens the batch to read it.
  const mayWrite = useMayWrite();
  const reviews =
    counts.pending > 0 && mayWrite({ method: 'POST', path: `/api/imports/${batch.id}/decide` });
  const where =
    batch.clientId === null
      ? 'Account-wide'
      : batch.propertyName === ''
        ? batch.clientName
        : `${batch.propertyName}, ${batch.clientName}`;
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <p className={surfaces['row-name']}>
          <Link href={`/imports/${batch.id}`}>{BATCH_SOURCE_LABELS[batch.source]}</Link>
          <span className={styles['file']}>
            {batch.fileName === '' ? 'pasted text' : batch.fileName}
          </span>
          {counts.pending > 0 ? (
            <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-wait'] ?? ''}`}>
              {plural(counts.pending, 'row', 'rows')} {t('import_review_page.to_review')}
            </span>
          ) : (
            <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-good'] ?? ''}`}>
              {t('imports_page.reviewed')}
            </span>
          )}
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{where}</span>
          <span>
            {t('import_review_page.as_of')} {formatDay(batch.asOf)}
          </span>
          <span>
            {counts.accepted} {t('imports_page.verified')} {counts.rejected}{' '}
            {t('imports_page.rejected')} {counts.same} {t('imports_page.already_recorded')}{' '}
            {counts.skipped} {t('import_page.skipped')}
          </span>
          <span>
            {t('imports_page.by')} {batch.createdByName === '' ? 'someone' : batch.createdByName}{' '}
            <time dateTime={batch.createdAt}>{formatWhen(batch.createdAt)}</time>
          </span>
        </p>
      </div>
      <div className={surfaces['row-actions']}>
        <Link
          className={`${reviews ? (buttons['primary'] ?? '') : (buttons['secondary'] ?? '')} ${buttons['small'] ?? ''}`}
          href={`/imports/${batch.id}`}
        >
          {reviews ? 'Review' : 'Open'}
        </Link>
      </div>
    </li>
  );
}

export function ImportsPage() {
  useDocumentTitle('Imports');
  const session = useSession();
  const scope = session.data?.authenticated === true ? (session.data.clientScope ?? null) : null;
  const batches = useImportBatches(scope);
  // Starting an import writes what it brings in, which a field seat does not.
  const mayWrite = useMayWrite();
  const starts = mayWrite({
    method: 'POST',
    path: scope === null ? '/api/imports' : `/api/clients/${scope}/imports`,
  });
  return (
    <>
      <PageHeader
        title={t('imports_page.imports')}
        lead={t('imports_page.bring_another_tool_s_records')}
      />
      {starts ? (
        <Section title={t('imports_page.start_an_import')}>
          <ul className={styles['starts']} aria-label={t('imports_page.start_an_import')}>
            {STARTS.filter((start) => scope === null || !start.accountWide).map((start) => (
              <li key={start.kind}>
                <Link className={styles['start']} href={`/imports/new/${start.kind}`}>
                  <span className={surfaces['badge']} aria-hidden="true">
                    <Icon name={start.icon} size="1.1rem" />
                  </span>
                  <span className={styles['start-text']}>
                    <strong>{t(start.title)}</strong>
                    <span>{t(start.text)}</span>
                  </span>
                  <Icon name="chevron-right" size="1rem" className={styles['chevron']} />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title={t('imports_page.imports_so_far')} count={batches.data?.batches.length}>
        <QueryState
          query={batches}
          what="imports"
          render={({ batches: list }) =>
            list.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="upload" size="1.5rem" />
                <p>{t('imports_page.nothing_has_been_imported_yet')}</p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('imports_page.imports')}>
                {list.map((batch) => (
                  <BatchRow key={batch.id} batch={batch} />
                ))}
              </ul>
            )
          }
        />
      </Section>
    </>
  );
}
