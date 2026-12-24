// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import {
  COMPLETENESS_CHECK_LABELS,
  type CompletenessCheckKey,
  type CompletenessNode,
  gapsOf,
} from '../../shared/completeness.ts';
import { completenessMark } from '../../shared/status-marks.ts';
import { useCompleteness } from '../api/completeness.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, sectionHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import styles from './Completeness.module.css';
import { StatusMark } from './StatusMark.tsx';

// How completely a property is documented, in the page's aside: the percentage
// with its mark and a bar, then each check with something missing — "Devices
// without a serial · 3 of 12" — and links to the first few nodes it found, so
// the gap is one tap from being filled. A property with nothing missing says so
// in one line.

interface CompletenessProps {
  readonly propertyId: string;
}

/** Where what a check found missing is filled in: the photos of a device, the plan of a room, or the page itself. */
function fixHref(check: CompletenessCheckKey, node: CompletenessNode): string {
  if (check === 'devicePhoto') {
    return sectionHref(node.type, node.id, 'files');
  }
  return check === 'roomOnPlan' && node.type === 'room'
    ? sectionHref('room', node.id, 'plan')
    : nodeHref(node.type, node.id);
}

export function Completeness({ propertyId }: CompletenessProps) {
  const query = useCompleteness(propertyId);
  return (
    <QueryState
      query={query}
      what="documentation score"
      render={({ completeness }) => {
        const gaps = gapsOf(completeness);
        return (
          <div className={styles['completeness']}>
            <p className={styles['score']}>
              <span className={styles['percent']}>
                {completeness.percent}
                {t('completeness.documented')}
              </span>
              <StatusMark mark={completenessMark(completeness.percent)} as="chip" />
            </p>
            <div className={styles['bar']} aria-hidden="true">
              <span
                className={styles['fill']}
                style={{ inlineSize: `${String(completeness.percent)}%` }}
              />
            </div>
            {gaps.length === 0 ? (
              <p className={surfaces['facts']}>
                {t('completeness.nothing_missing_every_check_is')}
              </p>
            ) : (
              // The gaps sit behind a closed disclosure: the figure and the
              // bar answer "how complete" at a glance, and the list repeats the
              // names of rooms and devices the page already links, so it is
              // opened when wanted rather than doubling every link on the page.
              <details className={styles['details']}>
                <summary>
                  {t('completeness.what_is_missing')} {gaps.length}{' '}
                  {gaps.length === 1 ? 'check' : 'checks'}
                </summary>
                <ul className={styles['gaps']} aria-label={t('completeness.what_is_missing_2')}>
                  {gaps.map((gap) => {
                    const missing = gap.total - gap.done;
                    const more = missing - gap.missing.length;
                    return (
                      <li key={gap.key} className={styles['gap']}>
                        <span className={styles['label']}>
                          {COMPLETENESS_CHECK_LABELS[gap.key]}
                          {gap.total > 1 ? (
                            <span className={styles['count']}>
                              {' '}
                              · {missing} {t('completeness.of')} {gap.total}
                            </span>
                          ) : null}
                        </span>
                        {gap.missing.length === 0 ? null : (
                          <span className={styles['nodes']}>
                            {gap.missing.map((node) => (
                              <Link key={node.id} href={fixHref(gap.key, node)}>
                                {node.name}
                              </Link>
                            ))}
                            {more > 0 ? (
                              <span>
                                {t('completeness.and')} {more} {t('completeness.more')}
                              </span>
                            ) : null}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </div>
        );
      }}
    />
  );
}
