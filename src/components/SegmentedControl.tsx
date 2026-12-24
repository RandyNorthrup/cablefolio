// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon, type IconName } from './Icon.tsx';
import styles from './SegmentedControl.module.css';
import type { CSSProperties } from 'react';

// One choice among a few, drawn as one control. Each option is a toggle button
// and exactly one is pressed, so a screen reader hears the group's name, then
// each choice and whether it is the one in force — the same semantics the
// topology page's four pictures had, now shared by the view pickers, the rack's
// Front/Back switch, and whatever else offers a short exclusive choice.

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** A glyph before the word; with `iconOnly` the word is spoken, not shown. */
  readonly icon?: IconName | undefined;
  /** A longer explanation, shown as the button's tooltip. */
  readonly hint?: string | undefined;
}

interface SegmentedControlProps<T extends string> {
  /** The group's spoken name ("Property view"). */
  readonly label: string;
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly options: readonly SegmentOption<T>[];
  /** Show each option's glyph alone; its word stays for the reader. */
  readonly iconOnly?: boolean | undefined;
  /** Wrap the options into rows of this many, for a narrow column. */
  readonly columns?: number | undefined;
  readonly disabled?: boolean | undefined;
}

export function SegmentedControl<T extends string>({
  label,
  value,
  onChange,
  options,
  iconOnly = false,
  columns,
  disabled = false,
}: SegmentedControlProps<T>) {
  const style: CSSProperties | undefined =
    columns === undefined ? undefined : { gridTemplateColumns: `repeat(${String(columns)}, 1fr)` };
  // The last button of a row that is not full takes the rest of it, so the
  // frame never shows an empty cell.
  const rest = columns === undefined ? 1 : columns - ((options.length - 1) % columns);
  return (
    <div
      className={styles['segmented']}
      role="group"
      aria-label={label}
      data-columns={columns === undefined ? undefined : String(columns)}
      style={style}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          className={styles['segment']}
          type="button"
          aria-pressed={option.value === value}
          style={
            rest > 1 && index === options.length - 1
              ? { gridColumn: `span ${String(rest)}` }
              : undefined
          }
          data-tooltip={option.hint ?? (iconOnly ? option.label : undefined)}
          disabled={disabled}
          onClick={() => {
            if (option.value !== value) {
              onChange(option.value);
            }
          }}
        >
          {option.icon === undefined ? null : <Icon name={option.icon} size="1rem" />}
          <span className={iconOnly ? styles['hidden'] : undefined}>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
