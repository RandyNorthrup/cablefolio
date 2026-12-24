// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import fields from './form/fields.module.css';
import styles from './MappedColumn.module.css';

// The head of one column of a file being imported: the file's own name for it,
// and under it what the column fills. Every import that maps columns over its
// rows (a room's devices, a property's spreadsheet) heads them this way.

interface MappedColumnProps {
  /** The file's name for the column, or "Column 3" where it has none. */
  readonly name: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
}

export function MappedColumn({ name, value, options, onChange }: MappedColumnProps) {
  return (
    <th scope="col" className={styles['column']}>
      <span className={styles['name']}>{name}</span>
      <select
        className={`${fields['input'] ?? ''} ${fields['select'] ?? ''} ${styles['select'] ?? ''}`}
        aria-label={`${name} fills`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </th>
  );
}
