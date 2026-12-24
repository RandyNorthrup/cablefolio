// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { formatWhen } from '../../shared/date-format.ts';
import { EMPTY_LOG_FILTERS, type LogFilters } from '../../shared/log-filters.ts';
import { AUDIT_ACTIONS, AUDIT_LABELS } from '../../shared/schemas/audit.ts';
import { shownName, shownNameWithUsername } from '../../shared/schemas/user.ts';
import { auditCsvPath, useAuditLog } from '../api/audit.ts';
import { exposureHref, useUsers } from '../api/users.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './AuditLog.module.css';
import { CsvDownload } from './CsvDownload.tsx';
import { Icon } from './Icon.tsx';
import { type FilterOption, LogFilterBar } from './LogFilterBar.tsx';
import { LockedAction, PlanNote, usePlanFeature } from './PlanFeature.tsx';
import { SectionAction } from './Section.tsx';
import { ToolbarSelect } from './Toolbar.tsx';
import type { AuditAction, AuditEvent } from '../../shared/schemas/audit.ts';

// The security audit log, for admins and the owner: one sentence per event
// ("Alice Moss (alice) set the password of bob" — each person by their display
// name, with the username beside one), the note the Worker left beside it,
// when, from which address, and on which browser. A failed sign-in, a lockout,
// a wrong second-factor code, or a refused API token wears a warning pill, so a
// run of them stands out when the list is skimmed. An event with no actor to
// name (a bearer that was not even one of our tokens) reads as "Someone".
// Newest first, a page at a time; "Older" appends the entries before the oldest
// one shown. A page that fails to load, first or later, becomes the usual
// failure state with its "Try again", which brings back every page loaded so
// far. "Download CSV" saves every entry the filters match, not just the pages
// shown; the Worker refuses more than it carries in one file and says how many
// matched, and that refusal is shown here in its words. The offboarding preset
// opens one account's credential exposure report: what it revealed across the
// audit log and the change history, and has not changed since.

/** The events that record someone trying and failing to get in. */
const WARNINGS: ReadonlySet<AuditAction> = new Set<AuditAction>([
  'login_failed',
  'login_locked',
  'mfa_failed',
  'token_rejected',
]);

/**
 * A person in the log, named as every page names them (the display name,
 * else the username), with the username beside a display name: a display name
 * is the person's own to choose, and this log is where who did what to whom
 * must be beyond doubt.
 */
function Person({
  username,
  displayName,
}: {
  readonly username: string;
  readonly displayName: string;
}) {
  return (
    <>
      <strong>{shownName({ username, displayName })}</strong>
      {displayName === '' ? null : <span className={styles['detail']}> ({username})</span>}
    </>
  );
}

function Entry({ event }: { readonly event: AuditEvent }) {
  return (
    <li className={surfaces['row']}>
      <div className={styles['body']}>
        <p className={styles['line']}>
          {WARNINGS.has(event.action) ? (
            <span className={styles['warning']}>{t('audit_log.warning')}</span>
          ) : null}
          {event.actorUsername === '' ? (
            <strong>{t('audit_log.someone')}</strong>
          ) : (
            <Person username={event.actorUsername} displayName={event.actorDisplayName} />
          )}{' '}
          {event.label}
          {event.targetUsername === '' ? null : (
            <>
              {' '}
              <Person username={event.targetUsername} displayName={event.targetDisplayName} />
            </>
          )}
          {/* The dot is held to the words either side of it (no-break spaces), so
              a line never ends on it ("added a webhook ·"). */}
          {event.detail === '' ? null : (
            <span className={styles['detail']}>
              {'\u00A0·\u00A0'}
              {event.detail}
            </span>
          )}
        </p>
        {/* When, from where, on what: phrase by phrase, so "Chrome on Windows"
            wraps whole instead of leaving "Windows" alone on a line. */}
        <p className={`${styles['meta'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <time dateTime={event.at}>{formatWhen(event.at)}</time>
          <span>{event.ip}</span>
          <span>{event.device}</span>
        </p>
      </div>
    </li>
  );
}

/** The action choices the audit log's filter bar offers. */
const AUDIT_ACTION_OPTIONS: readonly FilterOption[] = AUDIT_ACTIONS.map((action) => ({
  value: action,
  label: AUDIT_LABELS[action],
}));

/**
 * The log's offboarding preset: one account's credential exposure report, on
 * the filter bar's row after the filters while it fits. As a toolbar of its own
 * under the bar, its one select sat alone on a second row with the row above
 * half empty.
 */
function ExposurePreset() {
  const users = useUsers(true);
  const [account, setAccount] = useState('');
  const list = users.data?.users ?? [];
  if (list.length === 0) {
    return null;
  }
  return (
    <div className={styles['preset']} role="group" aria-label={t('audit_log.audit_presets')}>
      <ToolbarSelect
        label={t('audit_log.credential_exposure_of')}
        value={account}
        onChange={(value) => {
          setAccount(value);
        }}
      >
        <option value="">{t('audit_log.choose_an_account')}</option>
        {list.map((user) => (
          <option key={user.id} value={user.id}>
            {shownNameWithUsername(user)}
          </option>
        ))}
      </ToolbarSelect>
      {account === '' ? null : (
        <Link
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          href={exposureHref(account)}
        >
          <Icon name="shield" />
          <span>{t('audit_log.open_exposure_report')}</span>
        </Link>
      )}
    </div>
  );
}

export function AuditLog() {
  const [filters, setFilters] = useState<LogFilters>(EMPTY_LOG_FILTERS);
  const log = useAuditLog(true, filters);
  const exportPlan = usePlanFeature('audit_export');
  return (
    <>
      <SectionAction>
        {exportPlan.included ? (
          <CsvDownload path={auditCsvPath(filters)} fallbackName="audit-log.csv" />
        ) : (
          <LockedAction label={t('audit_log.download_csv')} />
        )}
      </SectionAction>
      <LogFilterBar
        filters={filters}
        onChange={setFilters}
        actions={AUDIT_ACTION_OPTIONS}
        presets={<ExposurePreset />}
      />
      <PlanNote feature="audit_export" />
      <QueryState
        query={log}
        what="audit log"
        render={({ pages }) => {
          const events = pages.flatMap((page) => page.events);
          if (events.length === 0) {
            return (
              <p className={styles['empty']}>{t('audit_log.nothing_has_been_recorded_yet')}</p>
            );
          }
          return (
            <>
              <ul className={surfaces['rows']} aria-label={t('audit_log.audit_log')}>
                {events.map((event) => (
                  <Entry key={event.id} event={event} />
                ))}
              </ul>
              {log.hasNextPage ? (
                <div className={styles['more']}>
                  <button
                    className={buttons['secondary']}
                    type="button"
                    disabled={log.isFetchingNextPage}
                    onClick={() => {
                      void log.fetchNextPage();
                    }}
                  >
                    {log.isFetchingNextPage ? 'Loading older…' : 'Older'}
                  </button>
                </div>
              ) : null}
            </>
          );
        }}
      />
    </>
  );
}
