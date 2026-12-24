// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { Link } from 'wouter';
import { HISTORY_PAGE_SIZE } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { EMPTY_LOG_FILTERS, hasLogFilters, type LogFilters } from '../../shared/log-filters.ts';
import { NODE_TYPES } from '../../shared/schemas/common.ts';
import { CHANGE_ACTIONS } from '../../shared/schemas/history.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { type HistoryScope, useHistory } from '../api/history.ts';
import { useRevertChange } from '../api/recycle-bin.ts';
import { useMayWrite } from '../auth/session.ts';
import { DASHBOARD_CHANGE_ROWS, HISTORY_SHOWN_ROWS } from '../constants.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import styles from './History.module.css';
import { Icon } from './Icon.tsx';
import { type FilterOption, LogFilterBar } from './LogFilterBar.tsx';
import { NODE_KINDS } from './node-kinds.ts';
import { SectionAction } from './Section.tsx';
import { ShowMore, usePagedRows } from './ShowMore.tsx';
import type { Change, ChangeAction } from '../../shared/schemas/history.ts';

// Who changed what, newest first: one line per change ("randy edited this
// room · Name, Floor"), the fields an edit moved, and when. Entries about
// nodes beneath the page's node say where those sit. A node's history is a
// part of its page, fetched when that part is opened; the home page shows the
// newest changes beside the clients.

const VERB: Readonly<Record<ChangeAction, string>> = {
  created: 'added',
  updated: 'edited',
  deleted: 'removed',
  restored: 'restored from the recycle bin',
  reverted: 'reverted an edit of',
  moved: 'moved',
  reordered: 'reordered',
  duplicated: 'made a copy:',
  linked: 'linked',
  unlinked: 'unlinked',
  link_changed: 'changed a link of',
  photo_added: 'added a photo to',
  photo_changed: 'changed a photo caption on',
  photo_removed: 'removed a photo from',
  credentials_set: 'saved credentials for',
  credentials_removed: 'removed the credentials of',
  credentials_revealed: 'revealed the credentials of',
  photo_archived: 'archived a photo on',
  photo_restored: 'restored a photo on',
  note_added: 'added a note to',
  note_removed: 'removed a note from',
  import_completed: 'imported devices into',
  checklist_added: 'added a checklist to',
  checklist_item_done: 'checked off a step on',
  checklist_item_undone: 'unchecked a step on',
  checklist_item_na: 'marked a step N/A on',
  checklist_completed: 'completed a checklist on',
  checklist_removed: 'removed a checklist from',
  work_order_added: 'added a work order to',
  work_order_completed: 'completed a work order on',
  work_order_removed: 'removed a work order from',
  checklist_signed_off: 'took a customer sign-off on a checklist of',
  checklist_reopened: 're-opened a signed checklist of',
  work_order_signed_off: 'took a customer sign-off on a work order of',
  work_order_reopened: 're-opened a signed work order of',
  service_request_raised: 'raised a service request on',
  service_request_answered: 'answered a service request on',
  service_request_closed: 'closed a service request on',
  service_request_reopened: 'reopened a service request on',
  contact_added: 'added a contact to',
  contact_edited: 'edited a contact of',
  contact_removed: 'removed a contact from',
  access_set: 'saved the access codes of',
  access_removed: 'removed the access codes of',
  access_revealed: 'revealed the access codes of',
  vault_set: 'saved a vault entry for',
  vault_removed: 'removed a vault entry from',
  attachment_added: 'added a file to',
  attachment_edited: 'changed a file on',
  attachment_archived: 'archived a file on',
  attachment_restored: 'restored a file on',
  attachment_removed: 'removed a file from',
  pin_placed: 'pinned on a floor plan',
  pin_moved: 'moved the floor-plan pin of',
  pin_removed: 'unpinned from a floor plan',
  vlan_added: 'added a VLAN to',
  vlan_edited: 'edited a VLAN of',
  vlan_removed: 'removed a VLAN from',
  wlan_added: 'added a WLAN to',
  wlan_edited: 'edited a WLAN of',
  wlan_removed: 'removed a WLAN from',
  circuit_added: 'added a circuit to',
  circuit_edited: 'edited a circuit of',
  circuit_removed: 'removed a circuit from',
  reservation_added: 'reserved an address on',
  reservation_edited: 'edited an address reservation of',
  reservation_removed: 'released an address on',
  power_connected: 'plugged in',
  power_disconnected: 'unplugged',
  article_added: 'added an article to',
  article_edited: 'edited an article of',
  article_removed: 'removed an article from',
  article_reviewed: 'reviewed an article of',
  service_added: 'added a service entry to',
  service_edited: 'edited a service entry of',
  service_removed: 'removed a service entry from',
  stock_moved: 'moved the stock of',
  record_added: 'added a record to',
  record_edited: 'edited a record of',
  record_removed: 'removed a record from',
  length_estimated: 'took a length from the plan for',
  note_flagged: 'changed the flag of a note on',
  verified: 'verified on site',
  audit_started: 'started an audit of',
  audit_finished: 'finished an audit of',
  archived: 'archived',
  unarchived: 'unarchived',
  nfc_tag_written: 'wrote an NFC tag for',
  nfc_tag_locked: 'locked the NFC tag of',
  readings_imported: 'imported tester readings into',
  reading_added: 'recorded a tester reading on',
  reading_removed: 'removed a tester reading from',
  import_verified: 'verified an imported record on',
  import_change_rejected: 'rejected an imported change to',
};

const EMPTY_VALUE = '(empty)';

/** The action and resource-type choices the global history's filter bar offers. */
const HISTORY_ACTIONS: readonly FilterOption[] = CHANGE_ACTIONS.map((action) => ({
  value: action,
  label: VERB[action],
}));
const HISTORY_NODE_TYPES: readonly FilterOption[] = NODE_TYPES.map((type) => ({
  value: type,
  label: NODE_KINDS[type].label,
}));

function shown(value: string): string {
  return value === '' ? EMPTY_VALUE : value;
}

/** The names between the page's node and the changed node, for "where". */
function placeOf(change: Change, scope: HistoryScope | null): string {
  const below = change.path.slice(0, -1);
  const from = scope === null ? 0 : below.findIndex((entry) => entry.id === scope.id) + 1;
  return below
    .slice(from)
    .map((entry) => entry.name)
    .join(' › ');
}

/** Ids of nodes the list shows being removed, so earlier entries about them do not link. */
function removedIds(changes: readonly Change[]): ReadonlySet<string> {
  return new Set(
    changes.filter((change) => change.action === 'deleted').map((change) => change.nodeId),
  );
}

function Entry({
  change,
  scope,
  removed,
}: {
  readonly change: Change;
  readonly scope: HistoryScope | null;
  readonly removed: ReadonlySet<string>;
}) {
  const kind = NODE_KINDS[change.nodeType];
  const isThisNode = scope !== null && scope.id === change.nodeId;
  const place = placeOf(change, scope);
  const gone = change.action === 'deleted' || change.path.some((entry) => removed.has(entry.id));
  const [reverting, setReverting] = useState(false);
  const revert = useRevertChange();
  const mayWrite = useMayWrite();
  // An edit whose replaced values were kept can be rolled back while the node
  // is there, by an account that may (a field seat may not).
  const revertible =
    (change.action === 'updated' || change.action === 'reverted') &&
    Object.keys(change.before).length > 0 &&
    !gone &&
    mayWrite({ method: 'POST', path: `/api/changes/${change.id}/revert` });
  let subject = <span className={styles['node']}>{change.nodeName}</span>;
  if (isThisNode) {
    subject = (
      <span className={styles['node']}>
        {t('history.this')} {kind.label}
      </span>
    );
  } else if (!gone) {
    subject = (
      <Link className={styles['node']} href={nodeHref(change.nodeType, change.nodeId)}>
        {change.nodeName}
      </Link>
    );
  }
  return (
    <li className={surfaces['row']}>
      <div className={styles['entry']}>
        <Icon name={kind.icon} size="1rem" />
        <div className={styles['body']}>
          <div className={styles['head']}>
            <p className={styles['line']}>
              <strong>{shownName(change)}</strong> {VERB[change.action]} {subject}
              {change.summary === '' ? null : (
                <span className={styles['summary']}> · {change.summary}</span>
              )}
            </p>
            <p className={styles['when']}>
              {place === '' || isThisNode ? null : <span>{place}</span>}
              <time dateTime={change.at}>{formatWhen(change.at)}</time>
            </p>
          </div>
          {change.fields.length === 0 ? null : (
            <ul className={styles['fields']} aria-label={t('history.changed_fields')}>
              {change.fields.map((field) => (
                <li key={`${field.label}:${field.before}:${field.after}`}>
                  <span className={styles['field-label']}>{field.label}:</span>{' '}
                  <span className={styles['before']}>{shown(field.before)}</span>
                  {' → '}
                  <span>{shown(field.after)}</span>
                </li>
              ))}
            </ul>
          )}
          {revertible ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Revert this edit of ${change.nodeName}`}
              disabled={revert.isPending}
              onClick={() => {
                setReverting(true);
              }}
            >
              <Icon name="undo" size="1rem" />
              {t('history.revert')}
            </button>
          ) : null}
        </div>
      </div>
      {reverting ? (
        <ConfirmSheet
          title={`Revert this edit of ${change.nodeName}?`}
          confirmLabel={revert.isPending ? 'Reverting…' : 'Revert'}
          confirmClassName={buttons['primary']}
          disabled={revert.isPending}
          onConfirm={() => {
            revert.mutate(change.id, {
              onSuccess: () => {
                setReverting(false);
              },
            });
          }}
          onClose={() => {
            setReverting(false);
          }}
        >
          <p className={confirm['text']}>{t('history.the_fields_this_edit_changed')}</p>
        </ConfirmSheet>
      ) : null}
    </li>
  );
}

/**
 * The changes, the newest first and a few more a press: a whole page of
 * fifty drawn at once outgrew whatever sat beside it.
 */
function ChangeList({
  changes,
  truncated,
  scope,
}: {
  readonly changes: readonly Change[];
  readonly truncated: boolean;
  readonly scope: HistoryScope | null;
}) {
  const paged = usePagedRows(changes, scope === null ? DASHBOARD_CHANGE_ROWS : HISTORY_SHOWN_ROWS);
  const removed = removedIds(changes);
  return (
    <div className={styles['list']}>
      <ul className={surfaces['rows']} aria-label={t('history.changes')}>
        {paged.drawn.map((change) => (
          <Entry key={change.id} change={change} scope={scope} removed={removed} />
        ))}
      </ul>
      <ShowMore more={paged.more} onShowMore={paged.showMore} />
      {truncated && paged.more === 0 ? (
        <p className={styles['more']}>
          {t('history.showing_the_latest')} {HISTORY_PAGE_SIZE} {t('history.changes_2')}
        </p>
      ) : null}
    </div>
  );
}

interface HistoryProps {
  /** The node whose history to show, or null for the whole map. */
  readonly scope: HistoryScope | null;
}

/**
 * The changes to a node and to what is beneath it, or to the whole map. The
 * map's can be narrowed to an action, a kind, a person, or a span of days.
 */
export function History({ scope }: HistoryProps) {
  const [filters, setFilters] = useState<LogFilters>(EMPTY_LOG_FILTERS);
  // Folded away: the list is read far more often than it is narrowed.
  const [narrowing, setNarrowing] = useState(false);
  const filtersId = useId();
  const history = useHistory(scope, scope === null ? filters : undefined);
  return (
    <>
      {scope === null ? (
        <SectionAction>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-expanded={narrowing}
            aria-controls={narrowing ? filtersId : undefined}
            onClick={() => {
              setNarrowing(!narrowing);
            }}
          >
            <Icon name="filter" />
            {hasLogFilters(filters) ? t('history.filters_on') : t('history.filter_changes')}
          </button>
        </SectionAction>
      ) : null}
      {narrowing ? (
        <div id={filtersId}>
          <LogFilterBar
            filters={filters}
            onChange={setFilters}
            actions={HISTORY_ACTIONS}
            nodeTypes={HISTORY_NODE_TYPES}
          />
        </div>
      ) : null}
      <QueryState
        query={history}
        what="history"
        render={({ changes, truncated }) =>
          changes.length === 0 ? (
            <p className={styles['empty']}>{t('history.no_changes_recorded_yet')}</p>
          ) : (
            <ChangeList changes={changes} truncated={truncated} scope={scope} />
          )
        }
      />
    </>
  );
}
