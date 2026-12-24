// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';

/**
 * Whether a form's values differ from what it opened with. `values` is the
 * plain data the form would submit (strings, numbers, booleans, arrays,
 * objects built the same way each render), so a JSON snapshot is a faithful
 * comparison and needs no per-form equality code.
 */
export function useDirty(values: unknown): boolean {
  const [initial] = useState(() => JSON.stringify(values));
  return JSON.stringify(values) !== initial;
}
