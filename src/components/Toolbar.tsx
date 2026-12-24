// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import fields from './form/fields.module.css';
import { Icon, type IconName } from './Icon.tsx';
import styles from './Toolbar.module.css';

// The one toolbar, and the compact controls that sit on it. A row above a list,
// a table, or a drawing holds what narrows or arranges it — a view picker, a
// search box, a filter, an action at the end — every control at the small
// height. Pages used to draw this six ways; they draw this now.

interface ToolbarProps {
  /** What the row is for, spoken as the group's name ("Properties toolbar"). */
  readonly label: string;
  readonly children?: ReactNode;
  /** Controls pushed to the row's end. */
  readonly end?: ReactNode;
  readonly className?: string | undefined;
  /**
   * The labeled controls stand in columns of one width, each word over the same
   * edge, as many abreast as the room holds: a bar of filters (the change
   * log's) rather than a row of tools. Left to wrap as they fell, a narrow
   * column beside the client list started every field where its word happened
   * to end.
   */
  readonly aligned?: boolean | undefined;
}

export function Toolbar({ label, children, end, className, aligned = false }: ToolbarProps) {
  const bar = (
    <div
      className={[styles['bar'], aligned ? styles['aligned'] : undefined, className]
        .filter((name) => name !== undefined)
        .join(' ')}
      role="group"
      aria-label={label}
    >
      {children}
      {end === undefined ? null : <div className={styles['end']}>{end}</div>}
    </div>
  );
  // The columns give way to one row where the bar has the room for it, which is
  // read from the box it stands in: a history beside a list is narrow on a wide screen.
  return aligned ? <div className={styles['aligned-frame']}>{bar}</div> : bar;
}

interface ToolbarSearchProps {
  /** The box's spoken name; also its placeholder unless one is given. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string | undefined;
  readonly icon?: IconName | undefined;
}

/** A search or filter box on the row: a glyph inside a compact field. */
export function ToolbarSearch({
  label,
  value,
  onChange,
  placeholder,
  icon = 'search',
}: ToolbarSearchProps) {
  return (
    <span className={styles['search']}>
      <Icon name={icon} className={styles['search-icon']} size="1rem" />
      <input
        className={`${fields['input'] ?? ''} ${styles['input'] ?? ''}`}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </span>
  );
}

interface ToolbarFieldProps {
  readonly label: string;
  /** One control: an input or a select wearing the shared `fields.input` class. */
  readonly children: ReactNode;
}

/** A labeled control on the row: its word, then the control beside it. */
export function ToolbarField({ label, children }: ToolbarFieldProps) {
  return (
    <label className={styles['field']}>
      <span className={styles['field-label']}>{label}</span>
      {children}
    </label>
  );
}

interface ToolbarSelectProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The `<option>`s, grouped or not; the first is usually "every one". */
  readonly children: ReactNode;
}

/** A labeled choice on the row: which client, which room, which action. */
export function ToolbarSelect({ label, value, onChange, children }: ToolbarSelectProps) {
  return (
    <ToolbarField label={label}>
      <select
        className={`${TOOLBAR_INPUT_CLASS} ${fields['select'] ?? ''}`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </select>
    </ToolbarField>
  );
}

/** The class a control inside a `ToolbarField` wears so it takes the row's height. */
export const TOOLBAR_INPUT_CLASS = `${fields['input'] ?? ''} ${styles['input'] ?? ''}`;
