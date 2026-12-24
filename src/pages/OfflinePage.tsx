// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useState } from 'react';
import { BYTES_PER_KIBIBYTE, BYTES_PER_MEBIBYTE } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { NODE_TYPES } from '../../shared/schemas/common.ts';
import { Icon } from '../components/Icon.tsx';
import { NODE_KINDS } from '../components/node-kinds.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { StatusMark } from '../components/StatusMark.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { useToast } from '../components/Toast.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { forgetProperty, keepProperty } from '../offline/keep.ts';
import { queuedStatusMark } from '../offline/queue-marks.ts';
import { discardQueued, drainQueue, keepMine, retryQueued, takeTheirs } from '../offline/queue.ts';
import { useOfflineState } from '../offline/state.ts';
import { listQueue, readMeta } from '../offline/store.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './OfflinePage.module.css';
import type { KeptProperty, QueuedWrite } from '../offline/db.ts';

// Settings → Offline: what this device is holding, and what it still owes
// the server. Everything a person can do about a queued change is here —
// send it, try a failed one again, throw one away, or decide a conflict —
// because the pages the changes were made on have long since closed.

/**
 * The size a kept property takes on the device, in the unit that reads:
 * "512 bytes", "48 KB", "4.2 MB". In megabytes alone, a site of plans and
 * notes with few photos read "0.0 MB", which says nothing was kept.
 */
export function describeSize(bytes: number): string {
  if (bytes < BYTES_PER_KIBIBYTE) {
    return `${String(bytes)} bytes`;
  }
  const kilobytes = Math.round(bytes / BYTES_PER_KIBIBYTE);
  if (kilobytes < BYTES_PER_KIBIBYTE) {
    return `${String(kilobytes)} KB`;
  }
  return `${(bytes / BYTES_PER_MEBIBYTE).toFixed(1)} MB`;
}

const WRITE_VERBS: Readonly<Record<string, string>> = {
  POST: 'Add',
  PUT: 'Change',
  PATCH: 'Change',
  DELETE: 'Remove',
};

/** The collections that are no node's own, each as the app calls one of its rows. */
const WRITTEN_THINGS: Readonly<Record<string, string>> = {
  attachments: 'file',
  'checklist-items': 'checklist step',
  checklists: 'checklist',
  circuits: 'circuit',
  contacts: 'contact',
  'ip-reservations': 'reserved address',
  'nfc-tags': 'NFC tag',
  notes: 'note',
  photos: 'photo',
  records: 'record',
  reservations: 'reserved address',
  service: 'service entry',
  vlans: 'VLAN',
  wlans: 'WLAN',
  'work-orders': 'work order',
};

/** The writes that are an act and no row added or changed, by how their path ends. */
const WRITTEN_ACTS: readonly (readonly [ending: string, words: string])[] = [
  ['/audit-walk', 'Start the audit'],
  ['/audit-walk/verify', 'Mark something seen on the audit'],
  ['/audit-walk/finish', 'Finish the audit'],
];

/** The fields a row can carry its own name in, the first one that says something winning. */
const NAME_FIELDS = ['name', 'label', 'title'] as const;

function writtenName(body: unknown): string {
  if (typeof body !== 'object' || body === null) {
    return '';
  }
  const fields = new Map<string, unknown>(Object.entries(body));
  const named = NAME_FIELDS.map((field) => fields.get(field)).find(
    (value) => typeof value === 'string' && value !== '',
  );
  return typeof named === 'string' ? named : '';
}

/**
 * What a queued write does, in words: "Change room · Server room". The path
 * runs collection, id, collection, id, so what it writes to is its last
 * collection. A checklist's own `items` are its steps, not devices.
 */
export function describeWrite(write: Pick<QueuedWrite, 'method' | 'path' | 'body'>): string {
  const act = WRITTEN_ACTS.find(([ending]) => write.path.endsWith(ending));
  if (act !== undefined) {
    return act[1];
  }
  const segments = write.path.replace(/^\/api\//u, '').split('/');
  const last = segments[segments.length - (segments.length % 2 === 0 ? 2 : 1)] ?? '';
  const collection = segments[0] === 'checklists' && last === 'items' ? 'checklist-items' : last;
  const type = NODE_TYPES.find((entry) => nodeSegment(entry) === collection);
  const what =
    type === undefined
      ? (WRITTEN_THINGS[collection] ?? collection.replaceAll('-', ' '))
      : NODE_KINDS[type].label;
  const verb = WRITE_VERBS[write.method] ?? write.method;
  const name = writtenName(write.body);
  return `${verb} ${what}${name === '' ? '' : ` · ${name}`}`;
}

/** What a queued write is doing, in words. */
export function describeStatus(write: QueuedWrite): string {
  if (write.status === 'conflict') {
    return 'Changed elsewhere while it waited';
  }
  if (write.status === 'failed') {
    return `Refused: ${write.lastError}`;
  }
  if (write.attempts > 0) {
    return `Waiting to try again (${String(write.attempts)} so far)`;
  }
  return 'Waiting to send';
}

function KeptRow({
  kept,
  onChanged,
}: {
  readonly kept: KeptProperty;
  readonly onChanged: () => void;
}) {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      notify(done);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'That did not work', 'error');
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <p className={surfaces['row-name']}>{kept.name}</p>
        <p className={surfaces['facts']}>
          {t('offline_page.kept')} {formatWhen(kept.keptAt)} · {describeSize(kept.bytes)}
          {kept.skipped.length === 0
            ? ''
            : ` · ${String(kept.skipped.length)} too large to keep: ${kept.skipped.join(', ')}`}
          {kept.failed === undefined || kept.failed.length === 0
            ? ''
            : ` · ${String(kept.failed.length)} could not be read: ${kept.failed.join(', ')}`}
        </p>
      </div>
      <div className={surfaces['row-actions']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => await keepProperty(kept.propertyId), 'Refreshed');
          }}
        >
          <Icon name="undo" />
          {t('keep_offline.refresh')}
        </button>
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              await forgetProperty(kept.propertyId);
            }, 'Forgotten');
          }}
        >
          <Icon name="trash" />
          {t('keep_offline.forget')}
        </button>
      </div>
    </li>
  );
}

function ConflictSides({ write }: { readonly write: QueuedWrite }) {
  return (
    <div className={styles['sides']}>
      <div className={styles['side']}>
        <p className={styles['detail']}>{t('offline_page.what_you_changed')}</p>
        <pre>{JSON.stringify(write.mine, null, 2)}</pre>
      </div>
      <div className={styles['side']}>
        <p className={styles['detail']}>{t('offline_page.what_the_server_has')}</p>
        <pre>{JSON.stringify(write.serverCurrent, null, 2)}</pre>
      </div>
    </div>
  );
}

function QueueRow({
  write,
  onChanged,
}: {
  readonly write: QueuedWrite;
  readonly onChanged: () => void;
}) {
  const id = write.id ?? 0;
  const act = (work: () => Promise<void>) => {
    return () => {
      void work().finally(onChanged);
    };
  };
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <p className={surfaces['row-name']}>{describeWrite(write)}</p>
        <p className={surfaces['facts']}>
          <StatusMark mark={queuedStatusMark(write.status)} />
          {describeStatus(write)} {t('offline_page.made')} {formatWhen(write.createdAt)}
        </p>
        {write.status === 'conflict' ? <ConflictSides write={write} /> : null}
      </div>
      <div className={surfaces['row-actions']}>
        {write.status === 'conflict' ? (
          <>
            <button
              className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={act(async () => {
                await keepMine(id);
              })}
            >
              {t('offline_page.keep_mine')}
            </button>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={act(async () => {
                await takeTheirs(id);
              })}
            >
              {t('offline_page.take_theirs')}
            </button>
          </>
        ) : (
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={act(async () => {
              await retryQueued(id);
            })}
          >
            {t('offline_page.try_again')}
          </button>
        )}
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={act(async () => {
            await discardQueued(id);
          })}
        >
          {t('sheet.discard')}
        </button>
      </div>
    </li>
  );
}

export function OfflinePage() {
  useDocumentTitle('Offline');
  const { syncedAt } = useOfflineState();
  const [kept, setKept] = useState<readonly KeptProperty[] | null>(null);
  const [queue, setQueue] = useState<readonly QueuedWrite[] | null>(null);
  const reload = useCallback(() => {
    void readMeta().then((meta) => {
      setKept(meta.kept);
    });
    void listQueue().then((rows) => {
      setQueue(rows);
    });
  }, []);
  useEffect(reload, [reload]);
  return (
    <>
      <PageHeader
        title={t('offline_page.offline')}
        lead={
          <>
            {t('offline_page.what_this_device_holds_so')}
            {syncedAt === null ? '' : ` Last synced ${formatWhen(syncedAt)}.`}
          </>
        }
      />
      <Section title={t('offline_page.kept_properties')} count={kept?.length}>
        {kept === null ? <StatusMessage landing>{t('app_routes.loading')}</StatusMessage> : null}
        {kept?.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name="cloud" size="1.5rem" />
            <p>{t('offline_page.nothing_is_kept_yet_open')}</p>
          </div>
        ) : null}
        {kept === null || kept.length === 0 ? null : (
          <ul className={surfaces['rows']} aria-label={t('offline_page.kept_properties')}>
            {kept.map((entry) => (
              <KeptRow key={entry.propertyId} kept={entry} onChanged={reload} />
            ))}
          </ul>
        )}
      </Section>
      <Section
        title={t('offline_page.waiting_to_sync')}
        count={queue?.length}
        actions={
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              void drainQueue().finally(reload);
            }}
          >
            <Icon name="upload" />
            {t('offline_page.sync_now')}
          </button>
        }
      >
        {queue === null ? <StatusMessage landing>{t('app_routes.loading')}</StatusMessage> : null}
        {queue?.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name="check" size="1.5rem" />
            <p>{t('offline_page.everything_is_sent')}</p>
          </div>
        ) : null}
        {queue === null || queue.length === 0 ? null : (
          <ul className={surfaces['rows']} aria-label={t('offline_page.waiting_to_sync')}>
            {queue.map((write) => (
              <QueueRow key={write.id} write={write} onChanged={reload} />
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
