// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type CSSProperties } from 'react';
import surfaces from '../styles/surfaces.module.css';
import styles from './StatusMark.module.css';
import type { StatusMark as Mark } from '../../shared/status-marks.ts';

// The one component that shows a state. A port's, a device's, a run's, a
// link's, a tester's verdict, how full something is, what a queued write is
// doing — each arrives as a `StatusMark` from `shared/status-marks.ts` and is
// drawn the same way: a swatch in the state's own color and shape, with the
// state's word beside it.
//
// The color is an inline custom property holding a `var()`, never a literal,
// so the mark follows the theme exactly as a class would while the token stays
// the single place the color is written down.

/** The swatch's color, as the token the mark names. */
function colourOf(mark: Mark): CSSProperties {
  const style: CSSProperties & Record<'--status-colour', string> = {
    '--status-colour': `var(--${mark.token})`,
  };
  return style;
}

interface StatusMarkProps {
  readonly mark: Mark;
  /**
   * How it sits: `key` in a legend or a table cell, `chip` beside a name
   * where the state used to be a bare word in a pill.
   */
  readonly as?: 'key' | 'chip';
  /**
   * A figure shown in place of the state's word: a rack's "4 of 24U" beside the
   * swatch of the band it reads at, so the cell and the key above the table are
   * drawn alike and the band is told by its shape as well as its color. The
   * word is still there for a screen reader.
   */
  readonly value?: string | undefined;
}

export function StatusMark({ mark, as = 'key', value }: StatusMarkProps) {
  return (
    <span
      className={`${styles['mark'] ?? ''} ${(as === 'chip' ? styles['chip'] : '') ?? ''}`}
      style={colourOf(mark)}
      data-state={mark.id}
    >
      <span className={styles['swatch']} data-shape={mark.shape} aria-hidden="true" />
      {value === undefined ? (
        <span className={styles['label']}>{mark.label}</span>
      ) : (
        <>
          <span className={styles['value']}>{value}</span>
          <span className={surfaces['visually-hidden']}> ({mark.label})</span>
        </>
      )}
    </span>
  );
}

interface StatusLegendProps {
  /** Names the key: "Port state key", "Capacity key". */
  readonly label: string;
  readonly marks: readonly Mark[];
}

/**
 * The one key. A real list, so `role="list"` has the listitems it requires,
 * and every label is text in the text token rather than a colored fill read
 * as text.
 */
export function StatusLegend({ label, marks }: StatusLegendProps) {
  return (
    <ul className={styles['legend']} aria-label={label}>
      {marks.map((mark) => (
        <li key={mark.id}>
          <StatusMark mark={mark} />
        </li>
      ))}
    </ul>
  );
}
