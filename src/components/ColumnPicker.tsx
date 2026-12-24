// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './ColumnPicker.module.css';
import { Icon } from './Icon.tsx';
import { MoveUpDown } from './RowAction.tsx';
import { Sheet } from './Sheet.tsx';

// Which columns a table download carries, and in what order: a button saying
// how many are chosen, and a sheet where each column is checked or not and moved
// up or down. At least one column stays checked. Null means no choice was made:
// every column in the table's own order, or what the caller says instead (a
// report's sections follow its settings). The caller keeps the choice where it
// likes.

interface ColumnPickerProps {
  /** The table's name, for the button and the sheet ("Equipment"). */
  readonly table: string;
  /** Every column the table offers, in the whole download's order. */
  readonly columns: readonly string[];
  readonly chosen: readonly string[] | null;
  readonly onChange: (next: string[] | null) => void;
  /** What the things are called ("columns", "sections"); the button and the sheet say it. */
  readonly noun?: string | undefined;
  /** Whether the order matters (a table's columns) or only the choice (a report's sections). */
  readonly ordered?: boolean | undefined;
  /** What null stands for: every column, unless the caller says otherwise. */
  readonly defaults?: readonly string[] | undefined;
  /** What forgetting the choice means ("Use every column"; for sections, the settings' defaults). */
  readonly resetLabel?: string | undefined;
}

/** The chosen columns that still exist, or every column when none are chosen. */
export function activeColumns(
  columns: readonly string[],
  chosen: readonly string[] | null,
): string[] {
  const kept = chosen === null ? [] : chosen.filter((name) => columns.includes(name));
  return kept.length === 0 ? [...columns] : kept;
}

function sameAsWhole(columns: readonly string[], active: readonly string[]): boolean {
  return active.length === columns.length && active.every((name, index) => name === columns[index]);
}

export function ColumnPicker({
  table,
  columns,
  chosen,
  onChange,
  noun = 'columns',
  ordered = true,
  defaults = columns,
  resetLabel = 'Use every column',
}: ColumnPickerProps) {
  const [open, setOpen] = useState(false);
  // Where only the choice matters, it reads in the table's own order whichever was checked last.
  const inOrder = (names: readonly string[]) =>
    ordered ? [...names] : columns.filter((name) => names.includes(name));
  const active = inOrder(activeColumns(columns, chosen));
  // Ordered: the chosen ones first, in their order; otherwise the table's own order throughout.
  const order = ordered
    ? [...active, ...columns.filter((name) => !active.includes(name))]
    : [...columns];
  const commit = (next: string[]) => {
    const kept = inOrder(next);
    onChange(sameAsWhole(defaults, kept) ? null : kept);
  };
  const toggle = (name: string) => {
    commit(active.includes(name) ? active.filter((entry) => entry !== name) : [...active, name]);
  };
  const move = (name: string, delta: number) => {
    const from = active.indexOf(name);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= active.length) {
      return;
    }
    const next = [...active];
    next.splice(from, 1);
    next.splice(to, 0, name);
    commit(next);
  };
  const summary = sameAsWhole(columns, active)
    ? `All ${noun}`
    : `${String(active.length)} of ${String(columns.length)} ${noun}`;
  return (
    <>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-label={`${table} ${noun}: ${summary}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="grid" size="1rem" />
        {summary}
      </button>
      {open ? (
        <Sheet
          title={`${table} ${noun}`}
          onClose={() => {
            setOpen(false);
          }}
        >
          <p className={styles['lead']}>
            {t('column_picker.tick_the')} {noun} {t('column_picker.the_download_should_carry')}
            {ordered ? ' and put them in order' : ''}
            {t('column_picker.the_choice_is_kept_on')}
          </p>
          <ol className={styles['list']} aria-label={`${table} ${noun}`}>
            {order.map((name) => {
              const on = active.includes(name);
              const position = active.indexOf(name);
              // The last checked column stays: a download with no columns is nothing.
              const last = on && active.length === 1;
              return (
                <li key={name} className={styles['row']}>
                  <label className={styles['toggle']}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={last}
                      onChange={() => {
                        toggle(name);
                      }}
                    />
                    <span>{name}</span>
                  </label>
                  {on && ordered ? (
                    <span className={styles['moves']}>
                      <MoveUpDown
                        subject={name}
                        index={position}
                        count={active.length}
                        onMove={(by) => {
                          move(name, by);
                        }}
                      />
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <div className={styles['actions']}>
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                onChange(null);
              }}
            >
              {resetLabel}
            </button>
            <button
              className={buttons['primary']}
              type="button"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t('column_picker.done')}
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
