// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PopoverButton, type PopoverButtonProps } from '../PopoverButton.tsx';
import styles from './FilterMenu.module.css';

// One facet of a horizontal filter bar: a button that opens a small popover of
// checkboxes for a multi-select filter. The button carries a count badge and
// reads as on while anything is chosen, so the active state shows without
// opening it (the applied-filter pills below the bar are the fuller summary).
// Live-filtering: a check changes the result at once; there is no Apply step.

interface MenuOption {
  readonly value: string;
  readonly label: string;
}

interface FilterMenuProps {
  /** Button text and the popover's accessible name. */
  readonly label: string;
  readonly options: readonly MenuOption[];
  readonly selected: readonly string[];
  readonly onToggle: (value: string) => void;
  /** Shown inside the popover when there is nothing to choose. */
  readonly emptyLabel?: string;
  /** How the button is drawn, for a menu that chooses rather than narrows (a table's columns). */
  readonly button?: Partial<Pick<PopoverButtonProps, 'icon' | 'panelLabel' | 'count' | 'end'>>;
}

export function FilterMenu({
  label,
  options,
  selected,
  onToggle,
  emptyLabel,
  button,
}: FilterMenuProps) {
  return (
    <PopoverButton label={label} icon="filter" count={selected.length} {...button}>
      {() =>
        options.length === 0 ? (
          <p className={styles['empty']}>{emptyLabel ?? 'Nothing to choose'}</p>
        ) : (
          <div className={styles['options']}>
            {options.map((option) => (
              <label key={option.value} className={styles['option']}>
                <input
                  type="checkbox"
                  checked={selected.includes(option.value)}
                  onChange={() => {
                    onToggle(option.value);
                  }}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        )
      }
    </PopoverButton>
  );
}
