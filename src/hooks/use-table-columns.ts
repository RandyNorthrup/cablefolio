// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { safeStorage } from '../theme/theme.ts';

// The columns this device last chose for a table download, kept in local
// storage by table so the choice outlives the page. Null is every column, as a
// download without a choice has always been; a stored value that is not a list
// of names reads as that too.

const KEY_PREFIX = 'table-columns:';

function isNameList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry): entry is string => typeof entry === 'string')
  );
}

export function readTableColumns(table: string): string[] | null {
  const raw = safeStorage()?.getItem(`${KEY_PREFIX}${table}`) ?? null;
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isNameList(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function useTableColumns(
  table: string,
): readonly [string[] | null, (next: string[] | null) => void] {
  const [chosen, setChosen] = useState(() => readTableColumns(table));
  const update = (next: string[] | null) => {
    setChosen(next);
    const storage = safeStorage();
    if (next === null) {
      storage?.removeItem(`${KEY_PREFIX}${table}`);
    } else {
      storage?.setItem(`${KEY_PREFIX}${table}`, JSON.stringify(next));
    }
  };
  return [chosen, update];
}
