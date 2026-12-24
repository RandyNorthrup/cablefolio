// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { UNKNOWN_ADDRESS } from '../../../shared/constants.ts';
import { formatWhen } from '../../../shared/date-format.ts';
import { useEndOtherSessions, useEndSession, useSessions } from '../../api/security.ts';
import { SESSION_ROWS } from '../../constants.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import buttons from '../../styles/buttons.module.css';
import confirm from '../../styles/confirm.module.css';
import surfaces from '../../styles/surfaces.module.css';
import { ConfirmSheet } from '../ConfirmSheet.tsx';
import { errorsFromApi } from '../form/validation.ts';
import { Icon } from '../Icon.tsx';
import { Section } from '../Section.tsx';
import { ShowMore, usePagedRows } from '../ShowMore.tsx';
import { describeRelativeTime } from './relative-time.ts';
import styles from './SessionList.module.css';
import type { SessionEntry } from '../../../shared/schemas/user.ts';

// The devices this account is signed in on, this one and then newest use first, from the
// Worker's session rows: what browser and device, from where, when it
// started and was last seen. Any other one can be ended here; this one is
// ended by signing out.

const HANDHELD = /iPhone|iPad|Android/u;

type Ending = { readonly kind: 'one'; readonly entry: SessionEntry } | { readonly kind: 'others' };

function Device({ entry, now }: { readonly entry: SessionEntry; readonly now: number }) {
  return (
    <div className={styles['device']}>
      <Icon name={HANDHELD.test(entry.device) ? 'phone' : 'monitor'} className={styles['glyph']} />
      <div>
        <p className={styles['name']}>
          {entry.device}
          {entry.current ? (
            <span className={surfaces['chip']}>{t('session_list.this_device')}</span>
          ) : null}
        </p>
        <p className={styles['meta']}>
          {entry.ip === UNKNOWN_ADDRESS ? null : <span>{entry.ip}</span>}
          <span>
            {t('session_list.signed_in')} {formatWhen(entry.createdAt)}
          </span>
          <span>
            {t('session_list.last_active')} {describeRelativeTime(entry.lastSeenAt, now)}
          </span>
        </p>
      </div>
    </div>
  );
}

export function SessionList() {
  const sessions = useSessions();
  const endOne = useEndSession();
  const endOthers = useEndOtherSessions();
  const [ending, setEnding] = useState<Ending | null>(null);
  const close = () => {
    setEnding(null);
  };
  const others = (sessions.data?.sessions ?? []).filter((entry) => !entry.current).length;
  // "Last active" is measured from the moment the list was fetched, which is
  // what the times in it are relative to; a render later does not move it.
  const now = sessions.dataUpdatedAt;
  const rows = (sessions.data?.sessions ?? []).toSorted(
    (a, b) => Number(b.current) - Number(a.current),
  );
  const paged = usePagedRows(rows, SESSION_ROWS);

  return (
    <Section
      title={t('session_list.signed_in_devices')}
      count={sessions.data?.sessions.length}
      actions={
        sessions.isSuccess ? (
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={others === 0}
            onClick={() => {
              setEnding({ kind: 'others' });
            }}
          >
            {t('session_list.sign_out_everywhere_else')}
          </button>
        ) : undefined
      }
    >
      <QueryState
        query={sessions}
        what="devices"
        render={() => (
          <ul className={surfaces['rows']} aria-label={t('session_list.signed_in_devices')}>
            {paged.drawn.map((entry) => (
              <li key={entry.id} className={surfaces['row']}>
                <Device entry={entry} now={now} />
                {entry.current ? null : (
                  <button
                    className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    aria-label={`End session on ${entry.device}`}
                    onClick={() => {
                      setEnding({ kind: 'one', entry });
                    }}
                  >
                    {t('session_list.end_session')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      />
      {sessions.isSuccess && (paged.more > 0 || others === 0) ? (
        <div className={styles['footer']}>
          <ShowMore more={paged.more} onShowMore={paged.showMore} />
          {others === 0 ? (
            <p className={styles['note']}>{t('session_list.you_are_signed_in_on')}</p>
          ) : null}
        </div>
      ) : null}
      {ending?.kind === 'one' ? (
        <ConfirmSheet
          title={t('session_list.end_this_session')}
          confirmLabel={endOne.isPending ? 'Ending…' : 'End session'}
          disabled={endOne.isPending}
          error={endOne.isError ? errorsFromApi(endOne.error)['_form'] : undefined}
          onConfirm={() => {
            endOne.mutate(ending.entry.id, { onSuccess: close });
          }}
          onClose={close}
        >
          <p className={confirm['text']}>
            <strong>{ending.entry.device}</strong>
            {ending.entry.ip === UNKNOWN_ADDRESS ? '' : ` (${ending.entry.ip})`}{' '}
            {t('session_list.will_be_signed_out_whoever')}
          </p>
        </ConfirmSheet>
      ) : null}
      {ending?.kind === 'others' ? (
        <ConfirmSheet
          title={t('session_list.sign_out_everywhere_else_2')}
          confirmLabel={endOthers.isPending ? 'Signing out…' : 'Sign out everywhere else'}
          disabled={endOthers.isPending}
          error={endOthers.isError ? errorsFromApi(endOthers.error)['_form'] : undefined}
          onConfirm={() => {
            endOthers.mutate(undefined, { onSuccess: close });
          }}
          onClose={close}
        >
          <p className={confirm['text']}>
            {t('session_list.every_other_device_signed_in')}
            {others}
            {t('session_list.will_be_signed_out_this')}
          </p>
        </ConfirmSheet>
      ) : null}
    </Section>
  );
}
