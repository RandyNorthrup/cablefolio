// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import styles from './NudgePad.module.css';

// Single-pointer and keyboard movement buttons (WCAG 2.2 SC 2.5.7 Dragging
// Movements). Shared by the topology inspector, floor-plan shape inspector, and
// photo markup dialog so every drag interaction has a keyboard- and
// tap-accessible equivalent with zero duplication.

interface NudgePadProps {
  /** Visible and accessible group label (e.g. "Move device"). */
  readonly label: string;
  /** Called with unit direction deltas (-1, 0, or 1). */
  readonly onMove: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void;
  /** Optional reset callback (e.g. restore automatic topology placement). */
  readonly onReset?: (() => void) | undefined;
  readonly disabled?: boolean;
}

export function NudgePad({ label, onMove, onReset, disabled = false }: NudgePadProps) {
  const buttonClass = `${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`;
  return (
    <div className={styles['pad']} role="group" aria-label={label}>
      <span className={styles['label']}>{label}</span>
      <button
        type="button"
        className={buttonClass}
        aria-label={t('a11y.move_left')}
        disabled={disabled}
        onClick={() => {
          onMove(-1, 0);
        }}
      >
        <Icon name="arrow-left" />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={t('a11y.move_up')}
        disabled={disabled}
        onClick={() => {
          onMove(0, -1);
        }}
      >
        <Icon name="arrow-up" />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={t('a11y.move_down')}
        disabled={disabled}
        onClick={() => {
          onMove(0, 1);
        }}
      >
        <Icon name="arrow-down" />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={t('a11y.move_right')}
        disabled={disabled}
        onClick={() => {
          onMove(1, 0);
        }}
      >
        <Icon name="arrow-right" />
      </button>
      {onReset === undefined ? null : (
        <button type="button" className={buttonClass} disabled={disabled} onClick={onReset}>
          {t('a11y.reset_position')}
        </button>
      )}
    </div>
  );
}
