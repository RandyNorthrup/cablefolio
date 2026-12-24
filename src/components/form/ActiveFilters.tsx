// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import { Icon } from '../Icon.tsx';
import styles from './ActiveFilters.module.css';

// The applied-filter summary: one removable pill per active choice, plus a
// "Clear all". It repeats what the filter menus already hold so the current
// narrowing reads at a glance and each piece of it can be dropped in one tap —
// the "hidden filters after applying" mistake the pattern guide warns about.

export interface ActiveFilter {
  readonly id: string;
  /** What the pill reads, e.g. "Room: Server closet" or "Link: Fiber". */
  readonly label: string;
  readonly onRemove: () => void;
}

interface ActiveFiltersProps {
  readonly filters: readonly ActiveFilter[];
  readonly onClear: () => void;
}

export function ActiveFilters({ filters, onClear }: ActiveFiltersProps) {
  if (filters.length === 0) {
    return null;
  }
  return (
    <div className={styles['bar']} role="group" aria-label={t('active_filters.active_filters')}>
      {filters.map((filter) => (
        <span key={filter.id} className={styles['pill']}>
          <span>{filter.label}</span>
          <button
            className={styles['remove']}
            type="button"
            aria-label={`Remove ${filter.label}`}
            onClick={filter.onRemove}
          >
            <Icon name="x" size="0.85rem" />
          </button>
        </span>
      ))}
      <button
        className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''} ${styles['clear'] ?? ''}`}
        type="button"
        onClick={onClear}
      >
        {t('item_links.clear_all')}
      </button>
    </div>
  );
}
