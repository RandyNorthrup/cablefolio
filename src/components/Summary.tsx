// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatFigure, PENDING_FIGURE } from '../../shared/number-format.ts';
import { cableFigure, type TreeSummary, typeCounts } from '../../shared/summary.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { Icon, type IconName, itemIcon } from './Icon.tsx';
import styles from './Summary.module.css';

interface SummaryProps {
  /** The figures; undefined until they are read, or when they could not be. */
  readonly summary: TreeSummary | undefined;
  /** Whether figures not here yet are still coming, so the card keeps their place. */
  readonly pending?: boolean;
  /** Which room figure to show: all rooms, or only the ones below this room. */
  readonly roomsLabel?: string;
  readonly roomsValue?: number | undefined;
}

export interface Stat {
  readonly icon: IconName;
  readonly label: string;
  readonly value: string;
}

/**
 * Headline figures as tiles: a count and its label beside an icon. The frame
 * is what the tiles measure their room against, so they balance over as many
 * rows as the width needs (Summary.module.css) wherever the list is placed.
 */
export function StatList({ stats }: { readonly stats: readonly Stat[] }) {
  return (
    <div className={styles['frame']}>
      <ul className={styles['stats']}>
        {stats.map((stat) => (
          <li key={stat.label} className={styles['stat']}>
            <Icon name={stat.icon} className={styles['stat-icon']} />
            <span className={styles['value']}>{stat.value}</span>
            <span className={styles['label']}>{stat.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The rack space tile: left out once it is known that no rack has a height. */
function rackSpaceStats(summary: TreeSummary | undefined): Stat[] {
  if (summary === undefined) {
    return [{ icon: 'rack', label: 'Rack space', value: PENDING_FIGURE }];
  }
  return summary.rackUnits > 0
    ? [
        {
          icon: 'rack',
          label: 'Rack space',
          value: `${formatFigure(summary.rackUnitsUsed)} of ${formatFigure(summary.rackUnits)}U`,
        },
      ]
    : [];
}

/** The cable tile: the total, and beside its label the same in the other unit. */
function cableStat(summary: TreeSummary | undefined): Stat {
  const { value, note } =
    summary === undefined ? { value: PENDING_FIGURE, note: '' } : cableFigure(summary);
  return { icon: 'layers', label: note === '' ? 'Cable used' : `Cable used (${note})`, value };
}

/** A count, or the ellipsis that holds its place. */
function figure(value: number | undefined): string {
  return value === undefined ? PENDING_FIGURE : formatFigure(value);
}

/** The headline tiles, each holding its place with an ellipsis until there are figures. */
function headlineStats(
  summary: TreeSummary | undefined,
  roomsLabel: string,
  roomsValue: number | undefined,
): Stat[] {
  return [
    { icon: 'door', label: roomsLabel, value: figure(roomsValue ?? summary?.rooms) },
    { icon: 'rack', label: 'Racks', value: figure(summary?.racks) },
    ...rackSpaceStats(summary),
    { icon: 'device', label: 'Devices', value: figure(summary?.items) },
    { icon: 'cable', label: 'Cable runs', value: figure(summary?.drops) },
    cableStat(summary),
  ];
}

/** Every device type present with its count, or a line saying there is none. */
function DeviceTypes({ summary }: { readonly summary: TreeSummary }) {
  const types = typeCounts(summary);
  if (types.length === 0) {
    return <p className={styles['empty']}>{t('summary.no_devices_recorded_yet')}</p>;
  }
  return (
    <ul className={styles['types']} aria-label={t('summary.devices_by_type')}>
      {types.map((entry) => (
        <li key={entry.type} className={styles['type']}>
          <Icon name={itemIcon(entry.type)} size="1rem" />
          <span>{entry.label}</span>
          <span className={styles['count']}>{formatFigure(entry.count)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "At a glance" card for a client, property, or room: headline counts and
 * total cable, then every device type present with its count. The figures come
 * after the page, so until then the card is drawn at its size without them:
 * it used to push everything under it down as it arrived, under the finger
 * reaching for it.
 */
export function Summary({
  summary,
  pending = false,
  roomsLabel = 'Rooms',
  roomsValue,
}: SummaryProps) {
  if (summary === undefined && !pending) {
    return null;
  }
  return (
    <section
      className={`${surfaces['card'] ?? ''} ${styles['card'] ?? ''}`}
      aria-label={t('summary.at_a_glance')}
      aria-busy={summary === undefined}
    >
      <StatList stats={headlineStats(summary, roomsLabel, roomsValue)} />
      {summary === undefined ? (
        <div className={styles['types-pending']} />
      ) : (
        <DeviceTypes summary={summary} />
      )}
    </section>
  );
}
