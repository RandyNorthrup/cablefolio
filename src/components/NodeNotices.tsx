// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import { type ArchivedMark } from '../../shared/schemas/client.ts';
import { isSafeHttpUrl, type PathEntry, ticketDisplayLabel } from '../../shared/schemas/common.ts';
import { BATCH_SOURCE_LABELS, type ImportProvenance } from '../../shared/schemas/import-batch.ts';
import { type Note, noteAuthor, type NoteNodeType } from '../../shared/schemas/note.ts';
import { ARCHIVED_MARK, noteLevelMark } from '../../shared/status-marks.ts';
import { useProvenance } from '../api/imports.ts';
import { useNodeFlags } from '../api/notes.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import { ArchiveAction } from './Archive.tsx';
import { Icon } from './Icon.tsx';
import { NODE_KINDS } from './node-kinds.ts';
import styles from './NodeNotices.module.css';
import { StatusMark } from './StatusMark.tsx';

// What a technician must read on arriving at a page: the flags pinned on this
// node and on every node above it — "Gate code changed" on the property shows
// on every room, rack, and device page beneath it. The most serious first, then
// the newest.
//
// A flag can be hidden for this view of the page, so a long one does not sit
// over the work; it is never hidden from the record. A hidden flag leaves a
// line saying so with a button that brings it back, and the next visit to the
// page shows it again. Unpinning, in the notes log, is what clears a flag.
//
// Above the flags, when the page is an archived client or property or sits
// under one: a banner saying so, that nothing here can be changed, and the way
// back — "Unarchive" for a manager on the archived record's own page, a link to
// that page from everywhere below it.
//
// And when an import made this node and no one has verified it yet, or an
// import proposes a change to it: a banner naming the import — the tool, the
// file, and the day the export describes — and the way to its review.

interface NodeNoticesProps {
  readonly type: NoteNodeType;
  readonly id: string;
  /** From the client down to this node, to name where each flag is pinned. */
  readonly path: readonly PathEntry[];
}

/** "this room", or the name of the node above it the flag is pinned on. */
function pinnedOn(note: Note, id: string, path: readonly PathEntry[]): string {
  if (note.nodeId === id) {
    return `this ${NODE_KINDS[note.nodeType].label}`;
  }
  const above = path.find((entry) => entry.id === note.nodeId);
  return above === undefined
    ? `a ${NODE_KINDS[note.nodeType].label} above`
    : `${above.name} (${NODE_KINDS[note.nodeType].label})`;
}

function Flag({
  note,
  where,
  onHide,
}: {
  readonly note: Note;
  readonly where: string;
  readonly onHide: () => void;
}) {
  return (
    <li className={styles['flag']} data-level={note.level}>
      <div className={styles['head']}>
        <StatusMark mark={noteLevelMark(note.level)} as="chip" />
        <span className={styles['meta']}>
          {t('node_notices.pinned_on')} {where} · {noteAuthor(note)} · {formatDay(note.createdAt)}
          {ticketDisplayLabel(note.ticketRef, note.ticketUrl) === '' ? null : (
            <>
              {' · '}
              {isSafeHttpUrl(note.ticketUrl) ? (
                <a href={note.ticketUrl} target="_blank" rel="noopener noreferrer">
                  {t('ticket.ticket', {
                    ticket: ticketDisplayLabel(note.ticketRef, note.ticketUrl),
                  })}
                </a>
              ) : (
                t('ticket.ticket', { ticket: note.ticketRef })
              )}
            </>
          )}
        </span>
        <button
          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''} ${styles['hide'] ?? ''}`}
          type="button"
          aria-label={`Hide this flag for now: ${note.body.slice(0, FLAG_NAME_LENGTH)}`}
          onClick={onHide}
        >
          <Icon name="x" />
          <span>{t('credentials.hide')}</span>
        </button>
      </div>
      <p className={styles['body']}>{note.body}</p>
    </li>
  );
}

/** How much of a flag's words name its hide button to a screen reader. */
const FLAG_NAME_LENGTH = 60;

/** The archived banner: what is archived, since when and by whom, and the way back. */
function ArchivedBanner({ mark, id }: { readonly mark: ArchivedMark; readonly id: string }) {
  const here = mark.id === id;
  const by = mark.archivedBy === '' ? '' : ` by ${mark.archivedBy}`;
  return (
    <section className={styles['archived']} aria-label={t('custom_types.archived')}>
      <StatusMark mark={ARCHIVED_MARK} as="chip" />
      <p className={styles['archived-text']}>
        {here ? `This ${mark.type}` : `The ${mark.type} ${mark.name}`}{' '}
        {t('node_notices.was_archived_on')} {formatDay(mark.archivedAt)}
        {by}. {here ? 'It is' : 'Everything in it is'} {t('node_notices.read_only_until_the')}{' '}
        {mark.type} {t('node_notices.is_unarchived')}
      </p>
      {here ? (
        <ArchiveAction type={mark.type} id={mark.id} name={mark.name} archived />
      ) : (
        <Link className={buttons['secondary']} href={nodeHref(mark.type, mark.id)}>
          {t('node_notices.open')} {mark.name}
        </Link>
      )}
    </section>
  );
}

/** The import that made this node and waits for it to be verified, or proposes changing it. */
function ImportedBanner({
  provenance,
  kind,
}: {
  readonly provenance: ImportProvenance;
  readonly kind: string;
}) {
  const file = provenance.fileName === '' ? '' : ` (${provenance.fileName})`;
  const what =
    provenance.action === 'create'
      ? `This ${kind} was imported from ${BATCH_SOURCE_LABELS[provenance.source]}${file}, as of ${formatDay(provenance.asOf)}, and no one has verified it yet.`
      : `${BATCH_SOURCE_LABELS[provenance.source]}${file}, as of ${formatDay(provenance.asOf)}, proposes changes to this ${kind}; nothing has been written over.`;
  return (
    <section className={styles['imported']} aria-label={t('node_notices.imported')}>
      <p>
        <Icon name="upload" size="1rem" /> {what}
      </p>
      {provenance.reviewable ? (
        <Link className={buttons['secondary']} href={`/imports/${provenance.batchId}`}>
          {t('import_review_link.review_the_import')}
        </Link>
      ) : null}
    </section>
  );
}

export function NodeNotices({ type, id, path }: NodeNoticesProps) {
  const flags = useNodeFlags(type, id);
  const imports = useProvenance(type, id);
  const waiting = (imports.data?.provenance ?? []).find((entry) => entry.state === 'pending');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  if (flags.isError) {
    return (
      <p className={styles['unread']}>
        <Icon name="info" size="1rem" />
        {t('node_notices.the_flags_pinned_on_this')}
      </p>
    );
  }
  const list = flags.data?.flags ?? [];
  const archived = flags.data?.archived ?? null;
  const shown = list.filter((note) => !hidden.has(note.id));
  const hiddenCount = list.length - shown.length;
  if (list.length === 0 && archived === null && waiting === undefined) {
    return null;
  }
  return (
    <div className={styles['notices']}>
      {archived === null ? null : <ArchivedBanner mark={archived} id={id} />}
      {waiting === undefined ? null : (
        <ImportedBanner provenance={waiting} kind={NODE_KINDS[type].label} />
      )}
      {list.length === 0 ? null : (
        <FlagList
          shown={shown}
          hiddenCount={hiddenCount}
          id={id}
          path={path}
          onHide={(note) => {
            setHidden((previous) => new Set([...previous, note.id]));
          }}
          onShowAll={() => {
            setHidden(new Set());
          }}
        />
      )}
    </div>
  );
}

interface FlagListProps {
  readonly shown: readonly Note[];
  readonly hiddenCount: number;
  readonly id: string;
  readonly path: readonly PathEntry[];
  readonly onHide: (note: Note) => void;
  readonly onShowAll: () => void;
}

function FlagList({ shown, hiddenCount, id, path, onHide, onShowAll }: FlagListProps) {
  return (
    <section className={styles['flag-group']} aria-label={t('node_notices.flags')}>
      {shown.length === 0 ? null : (
        <ul className={styles['flags']}>
          {shown.map((note) => (
            <Flag
              key={note.id}
              note={note}
              where={pinnedOn(note, id, path)}
              onHide={() => {
                onHide(note);
              }}
            />
          ))}
        </ul>
      )}
      {hiddenCount === 0 ? null : (
        <p className={styles['hidden']}>
          <Icon name="flag" size="1rem" />
          <span>
            {hiddenCount === 1 ? '1 flag hidden' : `${String(hiddenCount)} flags hidden`}{' '}
            {t('node_notices.for_now')}
          </span>
          <button
            className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={onShowAll}
          >
            {t('node_notices.show')} {hiddenCount === 1 ? 'it' : 'them'}
          </button>
        </p>
      )}
    </section>
  );
}
