// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { formatFigure } from '../../shared/number-format.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './Charts.module.css';
import type { ReactNode } from 'react';

// The dashboard's drawings, in plain SVG and CSS: a wheel (a ring split by
// share, or one share against a track as a gauge), columns over time, and
// ranked bars. Every figure is also words: the wheel's legend and the bars'
// list carry the numbers, and the columns describe themselves, so nothing
// is only a shape.

/** How many series colors there are before the wheel falls back to gray. */
const SERIES_COLOURS = 6;
/** The share (in percent of the ring) left clear between two slices. */
const SLICE_GAP = 1.2;
const FULL_RING = 100;
/** A wheel's ring is drawn in a box this wide, with the ring this thick. */
const RING_BOX = 42;
const RING_STROKE = 5;
/** Longer than this, a wheel's middle figure ("3,161 ft") is drawn a size smaller. */
const CENTRE_SHORT_CHARACTERS = 5;
/** The columns' drawing box. */
const COLUMNS_WIDTH = 320;
const COLUMNS_HEIGHT = 96;
/** How much of each column's slot the column itself takes. */
const COLUMN_FILL = 0.7;
const COLUMN_RADIUS = 1;
const PERCENT = 100;

function seriesColour(index: number, rest: boolean): string {
  return rest ? 'var(--chart-rest)' : `var(--chart-${String((index % SERIES_COLOURS) + 1)})`;
}

function share(value: number, total: number): string {
  const percent = (value / total) * PERCENT;
  return percent > 0 && percent < 1 ? '<1%' : `${String(Math.round(percent))}%`;
}

/**
 * How much of the dashboard's grid a card takes: one column, two when there
 * are two (`true`), or four when there are four (`'full'`).
 */
export type ChartCardWidth = boolean | 'full';

interface ChartCardProps {
  readonly title: string;
  /** A line under the title: what the figure covers, or a second figure in words. */
  readonly note?: string | undefined;
  readonly wide?: ChartCardWidth;
  readonly children: ReactNode;
}

/** A titled card on the dashboard's grid, one drawing each. */
export function ChartCard({ title, note, wide = false, children }: ChartCardProps) {
  const headingId = useId();
  const span = wide === 'full' ? styles['full'] : wide && styles['wide'];
  return (
    <section
      className={`${surfaces['card'] ?? ''} ${styles['card'] ?? ''} ${span === false ? '' : (span ?? '')}`}
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className={styles['title']}>
        {title}
      </h2>
      {note === undefined || note === '' ? null : <p className={styles['note']}>{note}</p>}
      {children}
    </section>
  );
}

export interface Slice {
  readonly label: string;
  readonly value: number;
  /** The gray "everything else" slice. */
  readonly rest?: boolean;
}

interface WheelProps {
  /** What the wheel splits, for assistive technology: "Properties by kind". */
  readonly title: string;
  readonly slices: readonly Slice[];
  /** The figure in the middle of the ring, and what it is. */
  readonly centre: { readonly value: string; readonly label: string };
  /** A gauge: the slices against a track of this size, and the legend says what is free. */
  readonly outOf?: number;
  /** Instead of the legend when there is nothing to split. */
  readonly emptyText: string;
}

interface Drawn extends Slice {
  readonly colour: string;
  readonly percent: number;
  readonly offset: number;
}

/**
 * The slices with a share, each with where on the ring it starts. A gauge
 * past its track (more drawn than budgeted) fills the whole ring; the legend
 * still says by how much.
 */
function layOut(slices: readonly Slice[], total: number): Drawn[] {
  let offset = 0;
  return slices
    .map((slice, index) => ({ ...slice, colour: seriesColour(index, slice.rest === true) }))
    .filter((slice) => slice.value > 0)
    .map((slice) => {
      const percent = Math.min((slice.value / total) * FULL_RING, FULL_RING - offset);
      const drawn = { ...slice, percent, offset };
      offset += percent;
      return drawn;
    });
}

/** A ring split by share, with the numbers beside it. */
export function Wheel({ title, slices, centre, outOf, emptyText }: WheelProps) {
  const sum = slices.reduce((total, slice) => total + slice.value, 0);
  const total = outOf ?? sum;
  const drawn = total > 0 ? layOut(slices, total) : [];
  // Slices keep a hair's gap between them; a lone slice, or a gauge's, runs unbroken.
  const gap = drawn.length > 1 ? SLICE_GAP : 0;
  const free = outOf === undefined ? 0 : Math.max(outOf - sum, 0);
  const radius = (RING_BOX - RING_STROKE) / 2;
  return (
    <figure className={styles['wheel']} aria-label={title}>
      <div className={styles['ring']}>
        <svg viewBox={`0 0 ${String(RING_BOX)} ${String(RING_BOX)}`} aria-hidden="true">
          <circle
            className={styles['track']}
            cx={RING_BOX / 2}
            cy={RING_BOX / 2}
            r={radius}
            strokeWidth={RING_STROKE}
          />
          {drawn.map((slice) => (
            <circle
              key={slice.label}
              cx={RING_BOX / 2}
              cy={RING_BOX / 2}
              r={radius}
              fill="none"
              stroke={slice.colour}
              strokeWidth={RING_STROKE}
              pathLength={FULL_RING}
              strokeDasharray={`${String(Math.max(slice.percent - gap, 0))} ${String(FULL_RING - Math.max(slice.percent - gap, 0))}`}
              strokeDashoffset={-slice.offset}
            />
          ))}
        </svg>
        <div className={styles['centre']}>
          <span
            className={styles['centre-value']}
            data-long={centre.value.length > CENTRE_SHORT_CHARACTERS ? '' : undefined}
          >
            {centre.value}
          </span>
          <span className={styles['centre-label']}>{centre.label}</span>
        </div>
      </div>
      {total === 0 ? (
        <p className={styles['empty']}>{emptyText}</p>
      ) : (
        <ul className={styles['legend']}>
          {drawn.map((slice) => (
            <li key={slice.label} className={styles['entry']}>
              <span className={styles['swatch']} style={{ background: slice.colour }} />
              <span className={styles['entry-label']}>{slice.label}</span>
              <span className={styles['entry-value']}>{formatFigure(slice.value)}</span>
              <span className={styles['entry-share']}>{share(slice.value, total)}</span>
            </li>
          ))}
          {outOf === undefined ? null : (
            <li className={styles['entry']}>
              <span className={`${styles['swatch'] ?? ''} ${styles['swatch-track'] ?? ''}`} />
              <span className={styles['entry-label']}>{t('charts.free')}</span>
              <span className={styles['entry-value']}>{formatFigure(free)}</span>
              <span className={styles['entry-share']}>{share(free, total)}</span>
            </li>
          )}
        </ul>
      )}
    </figure>
  );
}

export interface Point {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

interface ColumnsProps {
  readonly title: string;
  readonly points: readonly Point[];
  /** What is counted, plural: "changes". */
  readonly unit: string;
}

/** A column per point in time, the tallest marked; the drawing describes itself. */
export function Columns({ title, points, unit }: ColumnsProps) {
  const total = points.reduce((sum, point) => sum + point.value, 0);
  let peak: Point | null = null;
  for (const point of points) {
    if (peak === null || point.value > peak.value) {
      peak = point;
    }
  }
  const max = peak?.value ?? 0;
  const slot = points.length === 0 ? COLUMNS_WIDTH : COLUMNS_WIDTH / points.length;
  const width = slot * COLUMN_FILL;
  const first = points[0];
  const last = points.at(-1);
  const summary =
    total === 0 || peak === null
      ? `No ${unit} in this stretch`
      : `${formatFigure(total)} ${unit}, most on ${peak.label} with ${formatFigure(peak.value)}`;
  return (
    <figure className={styles['columns']} aria-label={title}>
      <svg
        className={styles['columns-drawing']}
        viewBox={`0 0 ${String(COLUMNS_WIDTH)} ${String(COLUMNS_HEIGHT)}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={summary}
      >
        {points.map((point, index) => {
          const height = max === 0 ? 0 : (point.value / max) * (COLUMNS_HEIGHT - COLUMN_RADIUS);
          return (
            <rect
              key={point.key}
              className={`${styles['column'] ?? ''} ${point === peak && point.value > 0 ? (styles['peak'] ?? '') : ''}`}
              x={index * slot + (slot - width) / 2}
              y={COLUMNS_HEIGHT - height}
              width={width}
              height={height}
              rx={COLUMN_RADIUS}
            >
              <title>{`${point.label}: ${String(point.value)} ${unit}`}</title>
            </rect>
          );
        })}
        <line
          className={styles['baseline']}
          x1={0}
          x2={COLUMNS_WIDTH}
          y1={COLUMNS_HEIGHT}
          y2={COLUMNS_HEIGHT}
        />
      </svg>
      <figcaption className={styles['axis']}>
        <span>{first?.label ?? ''}</span>
        <span className={styles['summary']}>{summary}</span>
        <span>{last?.label ?? ''}</span>
      </figcaption>
    </figure>
  );
}

export interface Bar {
  readonly key: string;
  readonly label: ReactNode;
  readonly value: number;
}

interface BarsProps {
  readonly title: string;
  /** In rank order; the first sets the scale. */
  readonly bars: readonly Bar[];
  /** What the figures count, plural: "devices". Said when they all tie. */
  readonly unit: string;
  readonly emptyText: string;
}

/**
 * Ranked horizontal bars: a label, the bar, and the figure. When every ranked
 * figure is the same, a row of identical full-length bars says nothing about
 * the ranking it appears to draw, so the tie is said in a line and the bars
 * are left out; the names and their figures stay.
 */
export function Bars({ title, bars, unit, emptyText }: BarsProps) {
  const max = Math.max(0, ...bars.map((bar) => bar.value));
  if (max === 0) {
    return <p className={styles['empty']}>{emptyText}</p>;
  }
  const tied = bars.length > 1 && bars.every((bar) => bar.value === max);
  return (
    <>
      {tied ? (
        <p className={styles['tie']}>
          {t('charts.all')} {bars.length} {t('charts.tie_on')} {max} {unit}.
        </p>
      ) : null}
      <ol className={styles['bars']} aria-label={title}>
        {bars.map((bar) => (
          <li
            key={bar.key}
            className={`${styles['bar'] ?? ''} ${tied ? (styles['bar-level'] ?? '') : ''}`}
          >
            <span className={styles['bar-label']}>{bar.label}</span>
            {tied ? null : (
              <span className={styles['bar-track']}>
                <span
                  className={styles['bar-fill']}
                  style={{ width: `${String((bar.value / max) * PERCENT)}%` }}
                />
              </span>
            )}
            <span className={styles['bar-value']}>{formatFigure(bar.value)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}
