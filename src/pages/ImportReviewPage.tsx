// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { IMPORT_REVIEW_PAGE_SIZE } from '../../shared/constants.ts';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { plural } from '../../shared/plural.ts';
import { isMissingRowDetail } from '../../shared/reconcile.ts';
import { articleHref } from '../../shared/schemas/article.ts';
import {
  BATCH_SOURCE_LABELS,
  type ImportBatch,
  type ImportDecisionResult,
  type ImportQueueRow,
  type ImportReviewFilter,
  IMPORT_ROW_KIND_LABELS,
  type ImportRowKind,
} from '../../shared/schemas/import-batch.ts';
import { describeApiFailure } from '../api/http.ts';
import { decideRows, useDecideRows, useImportBatch } from '../api/imports.ts';
import { useMayWrite } from '../auth/session.ts';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { Help } from '../components/Help.tsx';
import { Icon, type IconName } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { type SegmentOption, SegmentedControl } from '../components/SegmentedControl.tsx';
import { type Shortcut, ShortcutList } from '../components/ShortcutsOverlay.tsx';
import { Toolbar } from '../components/Toolbar.tsx';
import { DESKTOP_WIDTH_QUERY } from '../constants.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, vlanHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ImportReviewPage.module.css';
import { QueryState } from './query-state.tsx';

// The import review queue: one batch, what its file held, and what the import
// did with each row — made a record that waits to be verified, found one that
// differs and proposes the change, found one that matches, or skipped the row
// with the reason. A person accepts or rejects each waiting row, a selection,
// or every one at once; the keyboard does all of it without the mouse, so that
// five hundred rows can be reviewed in minutes, and "Accept all" works through
// the batch a request at a time with its progress on screen.

interface ImportReviewPageProps {
  readonly id: string;
}

/** Below desktop width the filters wrap into rows of this many. */
const FILTER_COLUMNS_NARROW = 2;

const KIND_ICONS: Readonly<Record<ImportRowKind, IconName>> = {
  client: 'building',
  property: 'home',
  room: 'door',
  rack: 'rack',
  item: 'device',
  drop: 'cable',
  link: 'link',
  reading: 'activity',
  contact: 'user',
  article: 'file-text',
  record: 'clock',
  vault: 'key',
  vlan: 'grid',
  note: 'pencil',
  attachment: 'download',
};

/** Where a row's record opens, for the kinds that have a page; null for the rest. */
function recordHref(row: ImportQueueRow): string | null {
  if (!row.exists || row.targetId === '') {
    return null;
  }
  switch (row.kind) {
    case 'client':
    case 'property':
    case 'room':
    case 'rack':
    case 'item':
    case 'drop': {
      return nodeHref(row.kind, row.targetId);
    }
    case 'article': {
      return articleHref(row.targetId);
    }
    case 'vlan': {
      return vlanHref(row.targetId);
    }
    case 'attachment': {
      return `/api/attachments/${row.targetId}/file`;
    }
    case 'link':
    case 'reading':
    case 'contact':
    case 'record':
    case 'vault':
    case 'note': {
      return null;
    }
  }
}

/**
 * Where the rows stand, each standing a filter with its count. What waits and
 * the whole batch are always there; the rest once a row has come to them, or
 * while one of them is the list on screen.
 */
function filterOptions(
  { counts }: ImportBatch,
  shown: ImportReviewFilter,
): SegmentOption<ImportReviewFilter>[] {
  const all = [
    { value: 'pending', name: 'To review', count: counts.pending },
    { value: 'accepted', name: 'Verified', count: counts.accepted },
    { value: 'rejected', name: 'Rejected', count: counts.rejected },
    { value: 'same', name: 'Already recorded', count: counts.same },
    { value: 'skipped', name: 'Skipped', count: counts.skipped },
    { value: 'all', name: 'All', count: counts.total },
  ] as const;
  return all
    .filter(
      ({ value, count }) => count > 0 || value === shown || value === 'pending' || value === 'all',
    )
    .map(({ value, name, count }) => ({ value, label: `${name} · ${String(count)}` }));
}

/** What the review's keys do, for the panel that lists them; a reader who decides nothing only moves. */
const MOVE_KEYS: readonly Shortcut[] = [
  { keys: ['J'], label: 'Next row (or the down arrow)' },
  { keys: ['K'], label: 'Previous row (or the up arrow)' },
];
const DECIDE_KEYS: readonly Shortcut[] = [
  { keys: ['A'], label: 'Accept the row, or the rows selected' },
  { keys: ['R'], label: 'Reject the row, or the rows selected' },
  { keys: ['Space'], label: 'Select the row' },
  { keys: ['X'], label: 'Select every row on the page still waiting' },
  { keys: ['Shift', 'A'], label: 'Accept everything waiting' },
];

/** The words for where a row stands. */
function standing(row: ImportQueueRow): { text: string; tone: 'wait' | 'good' | 'bad' | 'quiet' } {
  if (row.action === 'skip') {
    return { text: t('import_page.skipped_2'), tone: 'bad' };
  }
  if (row.action === 'same') {
    return { text: t('property_import_page.already_recorded'), tone: 'quiet' };
  }
  const isMissing = row.action === 'change' && isMissingRowDetail(row.detail);
  if (row.state === 'accepted') {
    return {
      text: isMissing
        ? t('import_review_page.marked_retired')
        : row.action === 'change'
          ? t('import_review_page.change_applied')
          : t('import_review_page.verified_2'),
      tone: 'good',
    };
  }
  if (row.state === 'rejected') {
    return {
      text: isMissing ? t('import_review_page.kept_installed') : t('import_review_page.rejected_2'),
      tone: 'bad',
    };
  }
  return {
    text: isMissing
      ? t('import_review_page.missing_from_export')
      : row.action === 'change'
        ? t('import_review_page.change_proposed')
        : t('import_review_page.new_not_yet_verified'),
    tone: 'wait',
  };
}

interface RowProps {
  readonly row: ImportQueueRow;
  readonly selected: boolean;
  readonly focused: boolean;
  readonly busy: boolean;
  readonly onSelect: () => void;
  readonly onFocus: () => void;
  readonly onDecide: (decision: 'accept' | 'reject') => void;
  /** The reader may accept and reject (a field seat may not). */
  readonly decides: boolean;
}

function QueueRow({
  row,
  selected,
  focused,
  busy,
  onSelect,
  onFocus,
  onDecide,
  decides,
}: RowProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused && ref.current !== null && !ref.current.contains(document.activeElement)) {
      ref.current.focus();
    }
  }, [focused]);
  const href = recordHref(row);
  const state = standing(row);
  // A row waiting for a decision offers one to a reader who may decide it.
  const decidable = row.state === 'pending' && decides;
  const name = row.label === '' ? `Row ${String(row.position + 1)}` : row.label;
  return (
    <div
      ref={ref}
      role="row"
      className={styles['row']}
      data-state={row.state}
      data-action={row.action}
      data-selected={selected ? '' : undefined}
      aria-selected={decidable ? selected : undefined}
      tabIndex={focused ? 0 : -1}
      aria-label={`${IMPORT_ROW_KIND_LABELS[row.kind]} ${name}: ${state.text}`}
      onFocus={onFocus}
    >
      <div role="gridcell" className={styles['pick']}>
        {decidable ? (
          <input
            type="checkbox"
            className={styles['check']}
            checked={selected}
            aria-label={`Select ${name}`}
            tabIndex={-1}
            onChange={onSelect}
          />
        ) : null}
      </div>
      <div role="gridcell" className={surfaces['badge']}>
        <Icon name={KIND_ICONS[row.kind]} size="1.1rem" />
      </div>
      <div role="gridcell" className={styles['body']}>
        <p className={styles['name']}>
          {href === null ? (
            <strong>{name}</strong>
          ) : (
            <Link href={href} tabIndex={-1}>
              {name}
            </Link>
          )}
          <span className={styles['state']} data-tone={state.tone}>
            {state.text}
          </span>
        </p>
        <p className={styles['detail']}>
          {[IMPORT_ROW_KIND_LABELS[row.kind], row.detail].filter((part) => part !== '').join(' · ')}
        </p>
        {row.changes.length === 0 ? null : (
          <dl className={styles['changes']} aria-label={`What would change on ${name}`}>
            {row.changes.map((change) => (
              <div key={change.key} className={styles['change']}>
                <dt>{change.label}</dt>
                <dd>
                  {change.secret ? (
                    <span className={styles['sealed']}>
                      <Icon name="lock" size="0.9rem" />{' '}
                      {t('import_review_page.differs_sealed_shown_only_on')}
                    </span>
                  ) : (
                    <>
                      <del>{change.before === '' ? 'empty' : change.before}</del>
                      <Icon name="chevron-right" size="0.9rem" />
                      <ins>{change.after === '' ? 'empty' : change.after}</ins>
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {row.decidedAt === null ? null : (
          <p className={styles['detail']}>
            {state.text} {t('credential_exchange.by')}{' '}
            {row.decidedByName === '' ? 'someone' : row.decidedByName}{' '}
            <time dateTime={row.decidedAt}>{formatWhen(row.decidedAt)}</time>
            {row.exists || row.state !== 'accepted' ? '' : ' · removed since'}
          </p>
        )}
      </div>
      {decidable ? (
        <div role="gridcell" className={styles['actions']}>
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            tabIndex={-1}
            disabled={busy}
            aria-label={`Accept ${name}`}
            onClick={() => {
              onDecide('accept');
            }}
          >
            <Icon name="check" size="1rem" />
            {t('import_review_page.accept')}
          </button>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            tabIndex={-1}
            disabled={busy}
            aria-label={`Reject ${name}`}
            onClick={() => {
              onDecide('reject');
            }}
          >
            <Icon name="x" size="1rem" />
            {t('credential_exchange.reject')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** What a bulk decision has done so far. */
interface BulkProgress {
  readonly decision: 'accept' | 'reject';
  readonly done: number;
  readonly total: number;
}

/** The refusals a decision came back with, said once under the toolbar. */
function Refusals({
  refused,
  onDismiss,
}: {
  readonly refused: ImportDecisionResult['refused'];
  readonly onDismiss: () => void;
}) {
  if (refused.length === 0) {
    return null;
  }
  return (
    <div className={styles['refused']} role="alert">
      <p className={styles['refused-title']}>
        {plural(refused.length, 'row was', 'rows were')} {t('import_review_page.not_decided')}
      </p>
      <ul>
        {refused.map((entry) => (
          <li key={entry.rowId}>
            <strong>{entry.label}</strong>: {entry.reason}
          </li>
        ))}
      </ul>
      <button
        className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        onClick={onDismiss}
      >
        {t('sheet.dismiss')}
      </button>
    </div>
  );
}

/** What the review's keys act on. */
interface KeyContext {
  readonly rows: readonly ImportQueueRow[];
  readonly focus: number;
  readonly selection: ReadonlySet<string>;
  readonly pendingTotal: number;
  readonly setFocus: (index: number) => void;
  readonly setSelection: (selection: ReadonlySet<string>) => void;
  readonly decideNamed: (decision: 'accept' | 'reject', rowIds: readonly string[]) => void;
  readonly acceptAll: () => void;
  /** The reader may decide rows; without it only the moves mean anything. */
  readonly decides: boolean;
}

/** Move by one row, to either end, or not at all; null for a key that is not a move. */
function movedFocus(key: string, focus: number, last: number): number | null {
  if (key === 'ArrowDown' || key === 'j') {
    return Math.min(focus + 1, last);
  }
  if (key === 'ArrowUp' || key === 'k') {
    return Math.max(focus - 1, 0);
  }
  if (key === 'Home') {
    return 0;
  }
  return key === 'End' ? last : null;
}

/**
 * One key of the review: move, accept or reject the focused row (or the rows
 * selected), select it, select the page, or accept everything waiting.
 * Whether the key meant anything.
 */
function reviewKey(key: string, shift: boolean, context: KeyContext): boolean {
  const moved = movedFocus(key, context.focus, context.rows.length - 1);
  if (moved !== null) {
    context.setFocus(moved);
    return true;
  }
  if (!context.decides) {
    return false;
  }
  if (key === 'A' && shift) {
    if (context.pendingTotal > 0) {
      context.acceptAll();
    }
    return true;
  }
  const row = context.rows[context.focus];
  if (row?.state !== 'pending') {
    return false;
  }
  if (key === 'a' || key === 'r') {
    const named = context.selection.size > 0 ? [...context.selection] : [row.id];
    context.decideNamed(key === 'a' ? 'accept' : 'reject', named);
    return true;
  }
  if (key === ' ') {
    const next = new Set(context.selection);
    if (next.has(row.id)) {
      next.delete(row.id);
    } else {
      next.add(row.id);
    }
    context.setSelection(next);
    return true;
  }
  if (key === 'x') {
    context.setSelection(
      new Set(context.rows.filter((entry) => entry.state === 'pending').map((entry) => entry.id)),
    );
    return true;
  }
  return false;
}

function Review({ id }: { readonly id: string }) {
  const [filter, setFilter] = useState<ImportReviewFilter>('pending');
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [focus, setFocus] = useState(0);
  const [bulk, setBulk] = useState<BulkProgress | null>(null);
  const [refused, setRefused] = useState<ImportDecisionResult['refused']>([]);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const query = useImportBatch(id, filter, offset);
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const decide = useDecideRows(id);
  const queryClient = useQueryClient();
  const busy = decide.isPending || bulk !== null;
  // A field seat reads what an import brought and decides none of it.
  const mayWrite = useMayWrite();
  const decides = mayWrite({ method: 'POST', path: `/api/imports/${id}/decide` });

  const decideNamed = (decision: 'accept' | 'reject', rowIds: readonly string[]) => {
    if (rowIds.length === 0) {
      return;
    }
    decide.mutate(
      { decision, rowIds: [...rowIds], all: false },
      {
        onSuccess: (result) => {
          setRefused(result.refused);
          setSelection(new Set());
        },
      },
    );
  };

  /** Every pending row, a request at a time, until none is left or a request settles none. */
  const decideAll = async (decision: 'accept' | 'reject', total: number) => {
    setFailure(null);
    setBulk({ decision, done: 0, total });
    const refusedAll: ImportDecisionResult['refused'] = [];
    let done = 0;
    try {
      for (;;) {
        const result = await decideRows(id, { decision, all: true });
        done += result.decided;
        refusedAll.push(...result.refused);
        setBulk({ decision, done, total });
        // A request that settled nothing has only refusals left; asking again would loop.
        if (result.remaining === 0 || result.decided === 0) {
          break;
        }
      }
    } catch (error) {
      setFailure(describeApiFailure(error));
    } finally {
      setRefused(refusedAll);
      setBulk(null);
      setSelection(new Set());
      await queryClient.invalidateQueries();
    }
  };

  return (
    <QueryState
      query={query}
      what="import"
      render={({ batch, rows, matching, nextOffset }) => {
        const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.altKey || event.ctrlKey || event.metaKey) {
            return;
          }
          const handled = reviewKey(event.key, event.shiftKey, {
            rows,
            focus,
            selection,
            pendingTotal: batch.counts.pending,
            setFocus,
            setSelection,
            decideNamed,
            acceptAll: () => {
              void decideAll('accept', batch.counts.pending);
            },
            decides,
          });
          if (handled) {
            event.preventDefault();
          }
        };
        const first = rows.length === 0 ? 0 : offset + 1;
        const where =
          batch.clientId === null
            ? 'An account-wide migration'
            : batch.propertyName === ''
              ? `Into ${batch.clientName}`
              : `Into ${batch.propertyName}, ${batch.clientName}`;
        return (
          <>
            <PageHeader
              back={{ href: '/imports', label: t('imports_page.imports') }}
              title={
                <>
                  {t('import_review_page.review')} {BATCH_SOURCE_LABELS[batch.source]}
                </>
              }
              lead={t('import_review_page.nothing_an_import_finds_already')}
            />
            <p
              className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''} ${styles['facts'] ?? ''}`}
            >
              <span>{batch.fileName === '' ? 'Pasted text' : batch.fileName}</span>
              <span>
                {t('import_review_page.as_of')} {formatDay(batch.asOf)}
              </span>
              <span>{where}</span>
              <span>
                {t('import_review_page.started_by')}{' '}
                {batch.createdByName === '' ? 'someone' : batch.createdByName}{' '}
                <time dateTime={batch.createdAt}>{formatWhen(batch.createdAt)}</time>
              </span>
              {batch.counts.changes === 0 ? null : (
                <span>{plural(batch.counts.changes, 'proposed change', 'proposed changes')}</span>
              )}
            </p>
            <Section
              title={t('import_review_page.imported_rows')}
              help={
                <Help label={t('shortcuts_overlay.keyboard_shortcuts')}>
                  <ShortcutList shortcuts={decides ? [...MOVE_KEYS, ...DECIDE_KEYS] : MOVE_KEYS} />
                </Help>
              }
              actions={
                batch.counts.pending === 0 || !decides ? undefined : (
                  <>
                    <button
                      className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirming(true);
                      }}
                    >
                      <Icon name="x" size="1rem" />
                      {t('import_review_page.reject_all')}
                    </button>
                    <button
                      className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void decideAll('accept', batch.counts.pending);
                      }}
                    >
                      <Icon name="check" size="1rem" />
                      {t('import_review_page.accept_all')} {batch.counts.pending}
                    </button>
                  </>
                )
              }
            >
              <Toolbar label={t('import_review_page.review_toolbar')}>
                <SegmentedControl
                  label={t('import_review_page.where_the_rows_stand')}
                  // The filters with their counts fit one row only on a desktop.
                  columns={wide ? undefined : FILTER_COLUMNS_NARROW}
                  value={filter}
                  onChange={(value) => {
                    setFilter(value);
                    setOffset(0);
                    setFocus(0);
                    setSelection(new Set());
                  }}
                  options={filterOptions(batch, filter)}
                />
              </Toolbar>
              {bulk === null ? null : (
                <div className={styles['progress']} role="status">
                  <span>
                    {bulk.decision === 'accept' ? 'Accepting' : 'Rejecting'} {bulk.done}{' '}
                    {t('completeness.of')} {bulk.total}…
                  </span>
                  <progress
                    max={bulk.total}
                    value={bulk.done}
                    aria-label={t('import_review_page.decided_so_far')}
                  />
                </div>
              )}
              {failure === null ? null : (
                <p className={styles['failure']} role="alert">
                  {failure}
                </p>
              )}
              <Refusals
                refused={refused}
                onDismiss={() => {
                  setRefused([]);
                }}
              />
              {selection.size === 0 ? null : (
                <div
                  className={styles['selection']}
                  role="group"
                  aria-label={t('import_review_page.selected_rows')}
                >
                  <span>
                    {plural(selection.size, 'row', 'rows')} {t('import_review_page.selected')}
                  </span>
                  <button
                    className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      decideNamed('accept', [...selection]);
                    }}
                  >
                    {t('import_review_page.accept_selected')}
                  </button>
                  <button
                    className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      decideNamed('reject', [...selection]);
                    }}
                  >
                    {t('import_review_page.reject_selected')}
                  </button>
                  <button
                    className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    onClick={() => {
                      setSelection(new Set());
                    }}
                  >
                    {t('client_table.clear')}
                  </button>
                </div>
              )}
              <p className={surfaces['visually-hidden']} id="review-keys">
                {t('import_review_page.arrows_move_between_rows')}
                {decides ? ` ${t('import_review_page.keys_that_decide')}` : ''}
              </p>
              {rows.length === 0 ? (
                <div className={surfaces['empty']}>
                  <Icon name="check" size="1.5rem" />
                  <p>{filter === 'pending' ? 'Nothing left to review.' : 'No rows here.'}</p>
                </div>
              ) : (
                // A grid (WAI-ARIA's pattern for a list whose rows carry
                // actions): one row is in the tab order at a time, and the
                // keys above act on it, or on the rows selected.
                <div
                  role="grid"
                  tabIndex={-1}
                  aria-multiselectable={decides}
                  className={`${surfaces['rows'] ?? ''} ${styles['rows'] ?? ''}`}
                  aria-label={t('import_review_page.imported_rows')}
                  aria-describedby="review-keys"
                  onKeyDown={onKey}
                >
                  {rows.map((row, index) => (
                    <QueueRow
                      key={row.id}
                      row={row}
                      selected={selection.has(row.id)}
                      focused={index === focus}
                      busy={busy}
                      onFocus={() => {
                        setFocus(index);
                      }}
                      onSelect={() => {
                        const next = new Set(selection);
                        if (next.has(row.id)) {
                          next.delete(row.id);
                        } else {
                          next.add(row.id);
                        }
                        setSelection(next);
                      }}
                      onDecide={(decision) => {
                        decideNamed(decision, [row.id]);
                      }}
                      decides={decides}
                    />
                  ))}
                </div>
              )}
              {matching > IMPORT_REVIEW_PAGE_SIZE ? (
                <div className={styles['pager']}>
                  <span>
                    {t('import_review_page.rows')} {first}–{offset + rows.length}{' '}
                    {t('completeness.of')} {matching}
                  </span>
                  <button
                    className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    disabled={offset === 0}
                    onClick={() => {
                      setOffset(Math.max(offset - IMPORT_REVIEW_PAGE_SIZE, 0));
                      setFocus(0);
                    }}
                  >
                    {t('import_review_page.previous')}
                  </button>
                  <button
                    className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    disabled={nextOffset === null}
                    onClick={() => {
                      setOffset(nextOffset ?? offset);
                      setFocus(0);
                    }}
                  >
                    {t('import_review_page.next')}
                  </button>
                </div>
              ) : null}
            </Section>
            {confirming ? (
              <ConfirmSheet
                title={`Reject all ${String(batch.counts.pending)} waiting rows?`}
                confirmLabel={t('import_review_page.reject_all')}
                disabled={busy}
                onConfirm={() => {
                  setConfirming(false);
                  void decideAll('reject', batch.counts.pending);
                }}
                onClose={() => {
                  setConfirming(false);
                }}
              >
                <p className={confirm['text']}>
                  {t('import_review_page.every_new_record_this_import')}
                </p>
              </ConfirmSheet>
            ) : null}
          </>
        );
      }}
    />
  );
}

export function ImportReviewPage({ id }: ImportReviewPageProps) {
  useDocumentTitle('Review an import');
  return <Review id={id} />;
}
