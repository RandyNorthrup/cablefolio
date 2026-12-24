// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { PORT_SIDE_LABELS, type TraceHop } from '../../shared/connections.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { Icon } from './Icon.tsx';
import styles from './TracePath.module.css';

// A cable trace as a list of hops: device port, panel port (front or rear),
// the run traveled, and where an unpatched run leads. Each device is a link
// to its page.

interface TracePathProps {
  readonly hops: readonly TraceHop[];
}

function sideLabel(hop: TraceHop): string {
  if (hop.side === null) {
    return '';
  }
  return ` (${PORT_SIDE_LABELS[hop.side]})`;
}

export function TracePath({ hops }: TracePathProps) {
  if (hops.length <= 1) {
    return <p className={styles['empty']}>{t('trace_path.nothing_is_connected_here_yet')}</p>;
  }
  return (
    <ol className={styles['path']} aria-label={t('item_links.cable_trace')}>
      {hops.map((hop, at) => (
        <li key={`${hop.itemId}:${String(hop.port)}:${String(at)}`} className={styles['hop']}>
          {hop.dropLabel === null ? null : (
            <span className={styles['via']}>
              <Icon name="cable" size="0.9rem" />
              {t('trace_path.via')} {hop.dropLabel}
            </span>
          )}
          {hop.itemId === '' ? (
            <span className={styles['end']}>
              {hop.itemName}
              {hop.roomName === null ? '' : ` to ${hop.roomName}`}
              {t('trace_path.not_patched_at_the_far')}
            </span>
          ) : (
            <>
              <Link className={styles['device']} href={nodeHref('item', hop.itemId)}>
                {hop.itemName}
              </Link>
              {hop.port === null ? '' : ` port ${String(hop.port)}`}
              {sideLabel(hop)}
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
