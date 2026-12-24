// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { formatWhen } from '../../shared/date-format.ts';
import { canDeleteNode, canManageUsers } from '../../shared/roles.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  usePurgeEntry,
  useRecycleBin,
  useRecycleBinDays,
  useRestoreEntry,
} from '../api/recycle-bin.ts';
import { useSession } from '../auth/session.ts';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { Icon } from '../components/Icon.tsx';
import { NODE_KINDS } from '../components/node-kinds.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './RecycleBinPage.module.css';
import type { RecycleBinEntry, RestoreResult } from '../../shared/schemas/recycle-bin.ts';

// The recycle bin: what was deleted in the last days the organization's tier
// keeps (RECYCLE_BIN_RETENTION_DAYS unless the tier keeps longer,
// useRecycleBinDays), where it was, who removed it, and two actions — put it
// back, or (a manager) remove it for good.

/** "Alpha › Studio": where the node was, above itself. */
function whereItWas(entry: RecycleBinEntry): string {
  return entry.path
    .slice(0, -1)
    .map((step) => step.name)
    .join(' › ');
}

/** "Everything came back." or what had to be left out. */
function describeRestore(result: RestoreResult): string {
  if (result.leftOut.length === 0) {
    return 'Everything came back.';
  }
  return `Left out: ${result.leftOut
    .map((left) => `${left.what} (${String(left.count)})`)
    .join(', ')} — what they pointed at is gone, or their place has since been taken.`;
}

/**
 * What a purge does with the bytes under the node (worker/db/recycle-bin.ts
 * `entryBytes`): files and signatures go with it, since no page lists them
 * once the node is gone; photos stay in the client's archived photos, unless
 * the client itself is what goes.
 */
function purgeNote(entry: RecycleBinEntry): string {
  return entry.nodeType === 'client'
    ? 'Its photos, files, and signatures are removed with it.'
    : 'Its files and signatures are removed with it; its photos stay in the client’s archived photos.';
}

function Entry({
  entry,
  mayRestore,
  mayPurge,
}: {
  readonly entry: RecycleBinEntry;
  readonly mayRestore: boolean;
  readonly mayPurge: boolean;
}) {
  const [purging, setPurging] = useState(false);
  const [restored, setRestored] = useState<RestoreResult | null>(null);
  const restore = useRestoreEntry();
  const purge = usePurgeEntry();
  const kind = NODE_KINDS[entry.nodeType];
  const place = whereItWas(entry);
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <p className={surfaces['row-name']}>
          <Icon name={kind.icon} size="1rem" />
          <span>
            {t('expiring_records.the')} {kind.label}{' '}
            {restored === null ? (
              <strong>{entry.nodeName}</strong>
            ) : (
              <Link href={nodeHref(entry.nodeType, entry.nodeId)}>{entry.nodeName}</Link>
            )}
            {entry.summary === '' ? '' : ` with ${entry.summary}`}
          </span>
        </p>
        {/* The row's facts: small and muted under the name, one phrase
            each, and a date never broken across two lines. */}
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{place === '' ? 'At the top' : `Was in ${place}`}</span>
          <span>
            {t('recycle_bin_page.removed_by')}{' '}
            {shownName({
              username: entry.deletedByUsername,
              displayName: entry.deletedByDisplayName,
            })}{' '}
            <time className={styles['when']} dateTime={entry.deletedAt}>
              {formatWhen(entry.deletedAt)}
            </time>
          </span>
          <span>
            {t('recycle_bin_page.purged')}{' '}
            <time className={styles['when']} dateTime={entry.expiresAt}>
              {formatWhen(entry.expiresAt)}
            </time>
          </span>
        </p>
        {restored === null ? null : <p role="status">{describeRestore(restored)}</p>}
      </div>
      {restored === null ? (
        <div className={surfaces['row-actions']}>
          {mayRestore ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Restore ${entry.nodeName}`}
              disabled={restore.isPending}
              onClick={() => {
                restore.mutate(entry.id, {
                  onSuccess: (result) => {
                    setRestored(result);
                  },
                });
              }}
            >
              <Icon name="undo" size="1rem" />
              {restore.isPending ? 'Restoring…' : 'Restore'}
            </button>
          ) : null}
          {mayPurge ? (
            <button
              className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Remove for good: ${entry.nodeName}`}
              onClick={() => {
                setPurging(true);
              }}
            >
              <Icon name="trash" size="1rem" />
              {t('recycle_bin_page.remove_for_good')}
            </button>
          ) : null}
        </div>
      ) : null}
      {purging ? (
        <ConfirmSheet
          title={`Remove ${entry.nodeName} for good?`}
          confirmLabel={purge.isPending ? 'Removing…' : 'Remove for good'}
          disabled={purge.isPending}
          onConfirm={() => {
            purge.mutate(entry.id, {
              onSuccess: () => {
                setPurging(false);
              },
            });
          }}
          onClose={() => {
            setPurging(false);
          }}
        >
          <p className={confirm['text']}>
            {t('expiring_records.the')} {kind.label} <strong>{entry.nodeName}</strong>
            {entry.summary === '' ? '' : ` and everything it held (${entry.summary})`}{' '}
            {t('recycle_bin_page.can_no_longer_be_restored')} {purgeNote(entry)}
          </p>
        </ConfirmSheet>
      ) : null}
    </li>
  );
}

export function RecycleBinPage() {
  useDocumentTitle('Recycle bin');
  const bin = useRecycleBin();
  const binDays = useRecycleBinDays();
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  const mayPurge = role !== undefined && canManageUsers(role);
  return (
    <>
      <PageHeader
        title={t('recycle_bin_page.recycle_bin')}
        lead={
          <>
            {t('recycle_bin_page.what_was_deleted_in_the')} {binDays}{' '}
            {t('recycle_bin_page.days_with_everything_the_delete')}
          </>
        }
      />
      <Section title={t('recycle_bin_page.deleted')} count={bin.data?.entries.length}>
        <QueryState
          query={bin}
          what="recycle bin"
          render={({ entries }) =>
            entries.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="trash" size="1.5rem" />
                <p>{t('recycle_bin_page.nothing_has_been_deleted_recently')}</p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('recycle_bin_page.deleted')}>
                {entries.map((entry) => (
                  <Entry
                    key={entry.id}
                    entry={entry}
                    mayRestore={role !== undefined && canDeleteNode(role, entry.nodeType)}
                    mayPurge={mayPurge}
                  />
                ))}
              </ul>
            )
          }
        />
      </Section>
    </>
  );
}
